import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runShellWithDurability } from "../durability/shell-runner.js";
import { checkSourceSyntax } from "../multi-file-transaction.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type {
  AgentToolDefinition,
  AgentToolExecutionContext,
  LspDiagnostic,
} from "../types.js";

export type DiagnosticsSeverity = LspDiagnostic["severity"];

export interface StructuredDiagnostic {
  path: string;
  line: number;
  column: number;
  severity: DiagnosticsSeverity;
  message: string;
  source: "tsc" | "vitest" | "node" | "unknown";
  code?: string;
}

export interface DiagnosticsCommandResult {
  command: string;
  args: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
  blocked?: boolean;
  cancelled?: boolean;
}

export type DiagnosticsCommandRunner = (input: {
  workspaceRoot: string;
  command: string;
  args: readonly string[];
  timeoutMs: number;
  signal?: AbortSignal;
  ctx: AgentToolExecutionContext;
}) => Promise<DiagnosticsCommandResult>;

/** Strict default — must finish well under typical 60s task budgets. */
export const DEFAULT_DIAGNOSTICS_TIMEOUT_MS = 15_000;
const DEFAULT_TIMEOUT_MS = DEFAULT_DIAGNOSTICS_TIMEOUT_MS;
const MAX_DIAGNOSTICS = 80;
const MAX_OUTPUT_CHARS = 24_000;
const DEFAULT_IDLE_TIMEOUT_MS = 8_000;

/** TypeScript compiler pretty=false / classic diagnostic line. */
const TSC_LINE_RE =
  /^(?<file>[^\s(].*?)\((?<line>\d+),(?<col>\d+)\):\s*(?<severity>error|warning|info|suggestion)\s+(?<code>TS\d+):\s*(?<message>.*)$/u;

/** Alternate tsc form: path:line:col - error TS####: message */
const TSC_COLON_RE =
  /^(?<file>[^:\n]+):(?<line>\d+):(?<col>\d+)\s*-\s*(?<severity>error|warning|info)\s+(?<code>TS\d+):\s*(?<message>.*)$/u;

/** Vitest / Jest stack location with line/col: ❯ path/file.test.ts:12:5 */
const VITEST_LOC_RE =
  /(?:❯|at)\s+(?<file>[^\s:]+\.(?:[jt]sx?|mjs|cjs|mts|cts)):(?<line>\d+)(?::(?<col>\d+))?/u;

const VITEST_FAIL_HEADER_RE =
  /^FAIL\s+(?<file>[^\s]+?\.(?:test|spec)\.[^\s]+)/u;

const VITEST_ASSERT_RE =
  /^\s*(?:AssertionError|Error):\s*(?<message>.+)$/u;

/** `node --check` / SyntaxError location: /abs/path/file.js:12 */
const NODE_CHECK_LOC_RE =
  /(?:^|\n)(?<file>[^\s:\n]+\.(?:[cm]?js|mjs)):(?<line>\d+)(?::(?<col>\d+))?/u;

const NODE_SYNTAX_RE =
  /^(?:(?<kind>SyntaxError|TypeError|ReferenceError|Error):\s*)(?<message>.+)$/mu;

function mapSeverity(raw: string): DiagnosticsSeverity {
  switch (raw.toLowerCase()) {
    case "error":
      return "error";
    case "warning":
      return "warning";
    case "suggestion":
    case "hint":
      return "hint";
    default:
      return "info";
  }
}

function normalizeDiagnosticPath(
  file: string,
  workspaceRoot: string,
): string {
  const trimmed = file.trim().replace(/\\/g, "/");
  if (trimmed.startsWith(workspaceRoot.replace(/\\/g, "/"))) {
    return trimmed
      .slice(workspaceRoot.replace(/\\/g, "/").length)
      .replace(/^\//, "");
  }
  return trimmed.replace(/^\.\//, "");
}

export function parseTscDiagnostics(
  output: string,
  workspaceRoot = "",
): StructuredDiagnostic[] {
  const diagnostics: StructuredDiagnostic[] = [];
  for (const rawLine of output.split(/\r?\n/u)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    const match = TSC_LINE_RE.exec(line) ?? TSC_COLON_RE.exec(line);
    if (!match?.groups) continue;
    const severity = mapSeverity(match.groups.severity ?? "error");
    diagnostics.push({
      path: normalizeDiagnosticPath(match.groups.file ?? "", workspaceRoot),
      line: Number(match.groups.line),
      column: Number(match.groups.col),
      severity,
      message: (match.groups.message ?? "").trim(),
      source: "tsc",
      ...(match.groups.code ? { code: match.groups.code } : {}),
    });
  }
  return diagnostics;
}

export function parseVitestDiagnostics(
  output: string,
  workspaceRoot = "",
): StructuredDiagnostic[] {
  const diagnostics: StructuredDiagnostic[] = [];
  const lines = output.split(/\r?\n/u);
  let pendingMessage: string | undefined;
  const failHeaders: { path: string; message: string }[] = [];

  for (const rawLine of lines) {
    const failHeader = VITEST_FAIL_HEADER_RE.exec(rawLine);
    if (failHeader?.groups?.file) {
      failHeaders.push({
        path: normalizeDiagnosticPath(failHeader.groups.file, workspaceRoot),
        message: rawLine.trim(),
      });
    }

    const assertMatch = VITEST_ASSERT_RE.exec(rawLine);
    if (assertMatch?.groups?.message) {
      pendingMessage = assertMatch.groups.message.trim();
    }

    const locMatch = VITEST_LOC_RE.exec(rawLine);
    if (locMatch?.groups?.file) {
      diagnostics.push({
        path: normalizeDiagnosticPath(locMatch.groups.file, workspaceRoot),
        line: Number(locMatch.groups.line),
        column: Number(locMatch.groups.col ?? "1") || 1,
        severity: "error",
        message: pendingMessage ?? (rawLine.trim() || "test failure"),
        source: "vitest",
      });
      pendingMessage = undefined;
    }
  }

  // Fallback: capture FAIL file headers when no precise stack locations exist.
  if (diagnostics.length === 0) {
    for (const header of failHeaders) {
      diagnostics.push({
        path: header.path,
        line: 1,
        column: 1,
        severity: "error",
        message: header.message,
        source: "vitest",
      });
    }
  }

  return diagnostics;
}

/** Parse `node --check` SyntaxError output into structured diagnostics. */
export function parseNodeCheckDiagnostics(
  output: string,
  workspaceRoot: string,
  fallbackPath: string,
): StructuredDiagnostic[] {
  const trimmed = output.trim();
  if (!trimmed) return [];

  const syntax = NODE_SYNTAX_RE.exec(trimmed);
  const message =
    syntax?.groups?.message?.trim() ||
    trimmed.split(/\r?\n/u).find((line) => line.trim())?.trim() ||
    "syntax error";

  const loc = NODE_CHECK_LOC_RE.exec(trimmed);
  const path = loc?.groups?.file
    ? normalizeDiagnosticPath(loc.groups.file, workspaceRoot)
    : fallbackPath;
  const line = Number(loc?.groups?.line ?? "1") || 1;
  const column = Number(loc?.groups?.col ?? "1") || 1;

  return [
    {
      path,
      line,
      column,
      severity: "error",
      message,
      source: "node",
      code: syntax?.groups?.kind ?? "SyntaxError",
    },
  ];
}

export function summarizeDiagnostics(input: {
  diagnostics: readonly StructuredDiagnostic[];
  typecheck?: DiagnosticsCommandResult;
  test?: DiagnosticsCommandResult;
  paths: readonly string[];
  mode?: DiagnosticsProjectMode;
}): {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  diagnostics: StructuredDiagnostic[];
  summary: string;
  mode?: DiagnosticsProjectMode;
  typecheck?: {
    exitCode: number | null;
    durationMs: number;
    timedOut?: boolean;
    blocked?: boolean;
    cancelled?: boolean;
  };
  test?: {
    exitCode: number | null;
    durationMs: number;
    timedOut?: boolean;
    blocked?: boolean;
    cancelled?: boolean;
  };
} {
  const capped = input.diagnostics.slice(0, MAX_DIAGNOSTICS);
  const errorCount = capped.filter((item) => item.severity === "error").length;
  const warningCount = capped.filter(
    (item) => item.severity === "warning",
  ).length;
  const blocked =
    input.typecheck?.blocked === true || input.test?.blocked === true;
  const timedOut =
    input.typecheck?.timedOut === true || input.test?.timedOut === true;
  const cancelled =
    input.typecheck?.cancelled === true || input.test?.cancelled === true;
  const typecheckFailed =
    input.typecheck !== undefined &&
    (input.typecheck.exitCode === null || input.typecheck.exitCode !== 0);
  const testFailed =
    input.test !== undefined &&
    (input.test.exitCode === null || input.test.exitCode !== 0);
  const ok =
    !blocked &&
    !timedOut &&
    !cancelled &&
    !typecheckFailed &&
    !testFailed &&
    errorCount === 0;

  const parts: string[] = [];
  parts.push(
    ok
      ? "Diagnostics clean"
      : `Diagnostics found ${errorCount} error(s), ${warningCount} warning(s)`,
  );
  if (input.mode) parts.push(`mode=${input.mode}`);
  if (input.paths.length > 0) {
    parts.push(`scoped to ${input.paths.length} path(s)`);
  }
  if (blocked) parts.push("command blocked by policy/sandbox");
  if (timedOut) parts.push("command timed out");
  if (cancelled) parts.push("command cancelled");
  for (const item of capped.slice(0, 12)) {
    parts.push(
      `${item.source} ${item.severity} ${item.path}:${item.line}:${item.column} ${item.message}`,
    );
  }
  if (capped.length > 12) {
    parts.push(`… ${capped.length - 12} more`);
  }

  return {
    ok,
    errorCount,
    warningCount,
    diagnostics: capped,
    summary: parts.join("\n"),
    ...(input.mode ? { mode: input.mode } : {}),
    ...(input.typecheck
      ? {
          typecheck: {
            exitCode: input.typecheck.exitCode,
            durationMs: input.typecheck.durationMs,
            ...(input.typecheck.timedOut ? { timedOut: true } : {}),
            ...(input.typecheck.blocked ? { blocked: true } : {}),
            ...(input.typecheck.cancelled ? { cancelled: true } : {}),
          },
        }
      : {}),
    ...(input.test
      ? {
          test: {
            exitCode: input.test.exitCode,
            durationMs: input.test.durationMs,
            ...(input.test.timedOut ? { timedOut: true } : {}),
            ...(input.test.blocked ? { blocked: true } : {}),
            ...(input.test.cancelled ? { cancelled: true } : {}),
          },
        }
      : {}),
  };
}

function truncateCombined(stdout: string, stderr: string): string {
  const combined = [stdout, stderr].filter(Boolean).join("\n");
  if (combined.length <= MAX_OUTPUT_CHARS) return combined;
  return `${combined.slice(0, MAX_OUTPUT_CHARS)}\n…[truncated]`;
}

export type DiagnosticsProjectMode = "typescript" | "node-check" | "skip";

/** Detect whether the workspace should use tsc or fast `node --check`. */
export function detectDiagnosticsProjectMode(
  workspaceRoot: string,
  paths: readonly string[] = [],
): DiagnosticsProjectMode {
  const hasTsconfig =
    existsSync(join(workspaceRoot, "tsconfig.json")) ||
    existsSync(join(workspaceRoot, "tsconfig.build.json"));
  if (hasTsconfig) return "typescript";

  const jsLike = paths.filter((path) =>
    /\.(?:[cm]?js|mjs)$/u.test(path),
  );
  const tsLike = paths.filter((path) =>
    /\.(?:[cm]?tsx?)$/u.test(path),
  );
  // Plain JS/ESM workspace (no tsconfig): never spawn tsc/npx.
  if (jsLike.length > 0 && tsLike.length === 0) return "node-check";
  if (paths.length === 0) return "node-check";
  // .ts files without tsconfig — still avoid hanging npx tsc; fall back to
  // node-check only for any accompanying JS, otherwise skip typecheck spawn.
  if (tsLike.length > 0) {
    return jsLike.length > 0 ? "node-check" : "skip";
  }
  return "node-check";
}

export function hasWorkspaceTsconfig(workspaceRoot: string): boolean {
  return (
    existsSync(join(workspaceRoot, "tsconfig.json")) ||
    existsSync(join(workspaceRoot, "tsconfig.build.json"))
  );
}

function resolveTypeScriptCommand(workspaceRoot: string): {
  command: string;
  prefixArgs: string[];
} | null {
  const localTsc = join(workspaceRoot, "node_modules", "typescript", "bin", "tsc");
  if (existsSync(localTsc)) {
    return { command: process.execPath, prefixArgs: [localTsc] };
  }
  const parentTsc = join(
    workspaceRoot,
    "..",
    "node_modules",
    "typescript",
    "bin",
    "tsc",
  );
  if (existsSync(parentTsc)) {
    return { command: process.execPath, prefixArgs: [parentTsc] };
  }
  // Never fall back to `npx tsc` — it can hang on network / prompts and blow
  // past task budgets. Callers should treat null as "tsc unavailable".
  return null;
}

function resolveVitestCommand(workspaceRoot: string): {
  command: string;
  prefixArgs: string[];
} | null {
  const localVitest = join(
    workspaceRoot,
    "node_modules",
    "vitest",
    "vitest.mjs",
  );
  if (existsSync(localVitest)) {
    return { command: process.execPath, prefixArgs: [localVitest] };
  }
  const binVitest = join(workspaceRoot, "node_modules", ".bin", "vitest");
  if (existsSync(binVitest)) {
    return { command: binVitest, prefixArgs: [] };
  }
  // Same rationale as tsc: never hang on npx download prompts.
  return null;
}

function isTestPath(path: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path);
}

function isNodeCheckablePath(path: string): boolean {
  return /\.(?:[cm]?js|mjs)$/u.test(path);
}

/** Top-level `import` / `export` — Node 22 `--check` on `.js` skips ESM syntax. */
export function looksLikeEsmSource(source: string): boolean {
  return /(?:^|\n)\s*(?:import|export)\b/u.test(source);
}

function workspacePackageTypeModule(workspaceRoot: string): boolean {
  const pkgPath = join(workspaceRoot, "package.json");
  if (!existsSync(pkgPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      type?: unknown;
    };
    return parsed.type === "module";
  } catch {
    return false;
  }
}

/**
 * Node 22 `node --check file.js` returns 0 for ESM `import`/`export` files even
 * when the source is syntactically invalid. Check those as a temp `.mjs` copy.
 * Node 24+ `--check` already treats detected ESM `.js` correctly; the copy is
 * still valid there.
 */
export function resolveNodeCheckTarget(input: {
  workspaceRoot: string;
  relativePath: string;
}): { checkPath: string; cleanup?: () => void } {
  const abs = join(input.workspaceRoot, input.relativePath);
  if (input.relativePath.endsWith(".mjs") || input.relativePath.endsWith(".cjs")) {
    return { checkPath: input.relativePath };
  }
  let source = "";
  try {
    source = readFileSync(abs, "utf8");
  } catch {
    return { checkPath: input.relativePath };
  }
  const asModule =
    workspacePackageTypeModule(input.workspaceRoot) || looksLikeEsmSource(source);
  if (!asModule) return { checkPath: input.relativePath };

  const dir = mkdtempSync(join(tmpdir(), "atl-nodecheck-"));
  const tmp = join(dir, "check.mjs");
  writeFileSync(tmp, source, "utf8");
  return {
    checkPath: tmp,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function diagnosticFromSyntaxMessage(
  path: string,
  message: string,
): StructuredDiagnostic {
  const lineMatch = /line (\d+)/u.exec(message);
  return {
    path,
    line: Number(lineMatch?.[1] ?? "1") || 1,
    column: 1,
    severity: "error",
    message,
    source: "node",
    code: "SyntaxError",
  };
}

export const defaultDiagnosticsCommandRunner: DiagnosticsCommandRunner = async ({
  workspaceRoot,
  command,
  args,
  timeoutMs,
  signal,
  ctx,
}) => {
  // Always run under SubprocessWatchdog (stdin closed, wall+idle timeout,
  // AbortSignal). Prefer the loop-armed durability config when present.
  const watchdog = ctx.durability?.subprocessWatchdog?.enabled
    ? ctx.durability.subprocessWatchdog
    : {
        enabled: true as const,
        wallClockTimeoutMs: timeoutMs,
        idleTimeoutMs: Math.min(DEFAULT_IDLE_TIMEOUT_MS, timeoutMs),
        gracePeriodMs: 1_000,
      };

  const result = await runShellWithDurability({
    workspaceRoot,
    command,
    args: [...args],
    timeoutMs,
    policyTool: "run_verification",
    ctx: signal ? { ...ctx, signal } : ctx,
    ...(ctx.durability?.commandSandbox
      ? { commandSandbox: ctx.durability.commandSandbox }
      : {}),
    watchdog,
  });
  return {
    command,
    args: [...args],
    exitCode: result.exitCode,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    durationMs: result.durationMs,
    ...(result.timedOut ? { timedOut: true } : {}),
    ...(result.blocked ? { blocked: true } : {}),
    ...(result.cancelled ? { cancelled: true } : {}),
  };
};

async function runNodeCheckDiagnostics(input: {
  workspaceRoot: string;
  paths: readonly string[];
  timeoutMs: number;
  ctx: AgentToolExecutionContext;
  runner: DiagnosticsCommandRunner;
}): Promise<{
  result: DiagnosticsCommandResult;
  diagnostics: StructuredDiagnostic[];
  raw: string;
}> {
  const targets = input.paths.filter(
    (path) =>
      isNodeCheckablePath(path) &&
      existsSync(join(input.workspaceRoot, path)),
  );

  if (targets.length === 0) {
    // No JS files to check — return clean immediately (do not spawn tsc/npx).
    return {
      result: {
        command: process.execPath,
        args: ["--check"],
        exitCode: 0,
        stdout: "",
        stderr: "node-check: no .js/.mjs/.cjs targets; skipped",
        durationMs: 0,
      },
      diagnostics: [],
      raw: "node-check: no .js/.mjs/.cjs targets; skipped",
    };
  }

  const diagnostics: StructuredDiagnostic[] = [];
  const rawChunks: string[] = [];
  let aggregateExit: number | null = 0;
  let durationMs = 0;
  let timedOut = false;
  let cancelled = false;
  let blocked = false;

  // Bound total work: one --check per file, shared timeout budget.
  const perFileTimeout = Math.max(
    1_000,
    Math.floor(input.timeoutMs / Math.max(targets.length, 1)),
  );

  for (const path of targets) {
    if (input.ctx.signal?.aborted) {
      cancelled = true;
      aggregateExit = null;
      break;
    }

    // In-process parse is Node-version independent (Node 22 `--check` misses
    // ESM `.js` syntax errors). Keep it as the first, hang-proof signal.
    try {
      const source = readFileSync(join(input.workspaceRoot, path), "utf8");
      const syntaxError = checkSourceSyntax(path, source);
      if (syntaxError) {
        aggregateExit = 1;
        diagnostics.push(diagnosticFromSyntaxMessage(path, syntaxError));
        rawChunks.push(`${path}: ${syntaxError}`);
      }
    } catch (error) {
      aggregateExit = 1;
      diagnostics.push({
        path,
        line: 1,
        column: 1,
        severity: "error",
        message: error instanceof Error ? error.message : String(error),
        source: "node",
      });
    }

    const target = resolveNodeCheckTarget({
      workspaceRoot: input.workspaceRoot,
      relativePath: path,
    });
    let result: DiagnosticsCommandResult;
    try {
      result = await input.runner({
        workspaceRoot: input.workspaceRoot,
        command: process.execPath,
        args: ["--check", target.checkPath],
        timeoutMs: perFileTimeout,
        ...(input.ctx.signal ? { signal: input.ctx.signal } : {}),
        ctx: input.ctx,
      });
    } finally {
      target.cleanup?.();
    }
    durationMs += result.durationMs;
    rawChunks.push(truncateCombined(result.stdout, result.stderr));
    if (result.timedOut) timedOut = true;
    if (result.cancelled) cancelled = true;
    if (result.blocked) blocked = true;
    if (result.exitCode !== 0 && result.exitCode !== null) {
      aggregateExit = result.exitCode;
      const parsed = parseNodeCheckDiagnostics(
        truncateCombined(result.stdout, result.stderr),
        input.workspaceRoot,
        path,
      ).map((item) => ({ ...item, path }));
      for (const item of parsed) {
        if (
          !diagnostics.some(
            (existing) =>
              existing.path === item.path &&
              existing.line === item.line &&
              existing.source === "node",
          )
        ) {
          diagnostics.push(item);
        }
      }
    } else if (result.exitCode === null && (result.timedOut || result.cancelled)) {
      aggregateExit = null;
      diagnostics.push({
        path,
        line: 1,
        column: 1,
        severity: "error",
        message: result.timedOut
          ? `node --check timed out after ${perFileTimeout}ms`
          : "node --check cancelled",
        source: "node",
      });
    }
  }

  return {
    result: {
      command: process.execPath,
      args: ["--check", ...targets],
      exitCode: aggregateExit,
      stdout: "",
      stderr: rawChunks.join("\n"),
      durationMs,
      ...(timedOut ? { timedOut: true } : {}),
      ...(cancelled ? { cancelled: true } : {}),
      ...(blocked ? { blocked: true } : {}),
    },
    diagnostics,
    raw: rawChunks.join("\n---\n"),
  };
}

export async function runIncrementalDiagnostics(input: {
  workspaceRoot: string;
  paths: readonly string[];
  typecheck: boolean;
  test: boolean;
  timeoutMs: number;
  ctx: AgentToolExecutionContext;
  runner?: DiagnosticsCommandRunner;
}): Promise<{
  payload: ReturnType<typeof summarizeDiagnostics> & {
    paths: string[];
    rawPreview?: string;
  };
}> {
  const runner = input.runner ?? defaultDiagnosticsCommandRunner;
  const diagnostics: StructuredDiagnostic[] = [];
  let typecheckResult: DiagnosticsCommandResult | undefined;
  let testResult: DiagnosticsCommandResult | undefined;
  const rawChunks: string[] = [];
  const mode = detectDiagnosticsProjectMode(
    input.workspaceRoot,
    input.paths,
  );

  if (input.typecheck) {
    if (mode === "node-check") {
      const nodeCheck = await runNodeCheckDiagnostics({
        workspaceRoot: input.workspaceRoot,
        paths: input.paths,
        timeoutMs: input.timeoutMs,
        ctx: input.ctx,
        runner,
      });
      typecheckResult = nodeCheck.result;
      rawChunks.push(nodeCheck.raw);
      diagnostics.push(...nodeCheck.diagnostics);
    } else if (mode === "typescript") {
      // Production never falls back to `npx tsc` (hang risk). Injectable test
      // runners may still receive a synthetic `tsc` argv when no local binary
      // exists so unit tests can stub compiler output.
      const tsc =
        resolveTypeScriptCommand(input.workspaceRoot) ??
        (input.runner ? { command: "tsc", prefixArgs: [] as string[] } : null);
      if (!tsc) {
        typecheckResult = {
          command: "tsc",
          args: ["--noEmit"],
          exitCode: 0,
          stdout: "",
          stderr:
            "tsc unavailable locally (refusing npx fallback to avoid hangs); skipped typecheck",
          durationMs: 0,
        };
        rawChunks.push(typecheckResult.stderr);
      } else {
        const hasTsconfig = hasWorkspaceTsconfig(input.workspaceRoot);
        const projectArgs =
          hasTsconfig && input.paths.length === 0
            ? [
                ...tsc.prefixArgs,
                "--noEmit",
                "--pretty",
                "false",
                "-p",
                existsSync(join(input.workspaceRoot, "tsconfig.json"))
                  ? "tsconfig.json"
                  : "tsconfig.build.json",
              ]
            : hasTsconfig && input.paths.length > 0
              ? [
                  ...tsc.prefixArgs,
                  "--noEmit",
                  "--pretty",
                  "false",
                  "-p",
                  existsSync(join(input.workspaceRoot, "tsconfig.json"))
                    ? "tsconfig.json"
                    : "tsconfig.build.json",
                ]
              : [
                  ...tsc.prefixArgs,
                  "--noEmit",
                  "--pretty",
                  "false",
                  ...input.paths.filter((path) =>
                    /\.[cm]?[jt]sx?$/u.test(path),
                  ),
                ];

        typecheckResult = await runner({
          workspaceRoot: input.workspaceRoot,
          command: tsc.command,
          args: projectArgs,
          timeoutMs: input.timeoutMs,
          ...(input.ctx.signal ? { signal: input.ctx.signal } : {}),
          ctx: input.ctx,
        });
        const combined = truncateCombined(
          typecheckResult.stdout,
          typecheckResult.stderr,
        );
        rawChunks.push(combined);
        const parsed = parseTscDiagnostics(combined, input.workspaceRoot);
        const filtered =
          input.paths.length === 0
            ? parsed
            : parsed.filter((item) =>
                input.paths.some(
                  (path) =>
                    item.path === path ||
                    item.path.endsWith(`/${path}`) ||
                    path.endsWith(`/${item.path}`),
                ),
              );
        diagnostics.push(...filtered);
      }
    } else {
      // mode === "skip"
      typecheckResult = {
        command: "typecheck",
        args: [],
        exitCode: 0,
        stdout: "",
        stderr:
          "typecheck skipped: no tsconfig.json and no plain JS targets for node --check",
        durationMs: 0,
      };
      rawChunks.push(typecheckResult.stderr);
    }
  }

  if (input.test) {
    const vitest = resolveVitestCommand(input.workspaceRoot);
    const testTargets =
      input.paths.length > 0 ? input.paths.filter(isTestPath) : [];
    // If caller passed implementation files, still attempt related *.test.* names.
    const inferred =
      testTargets.length > 0
        ? testTargets
        : input.paths.flatMap((path) => {
            if (!/\.[cm]?[jt]sx?$/u.test(path) || isTestPath(path)) return [];
            const base = path.replace(/\.[cm]?[jt]sx?$/u, "");
            return [`${base}.test.ts`, `${base}.test.tsx`, `${base}.spec.ts`];
          });
    const existingTargets = inferred.filter((path) =>
      existsSync(join(input.workspaceRoot, path)),
    );
    const runTargets =
      existingTargets.length > 0
        ? existingTargets
        : testTargets.length > 0
          ? testTargets
          : [];

    const vitestResolved =
      vitest ??
      (input.runner ? { command: "vitest", prefixArgs: [] as string[] } : null);
    if (!vitestResolved) {
      if (runTargets.length > 0 || input.paths.length === 0) {
        testResult = {
          command: "vitest",
          args: ["run"],
          exitCode: 0,
          stdout: "",
          stderr:
            "vitest unavailable locally (refusing npx fallback to avoid hangs); skipped tests",
          durationMs: 0,
        };
        rawChunks.push(testResult.stderr);
      }
    } else if (runTargets.length > 0 || input.paths.length === 0) {
      const args = [
        ...vitestResolved.prefixArgs,
        "run",
        "--reporter=verbose",
        ...runTargets,
      ];
      testResult = await runner({
        workspaceRoot: input.workspaceRoot,
        command: vitestResolved.command,
        args,
        timeoutMs: input.timeoutMs,
        ...(input.ctx.signal ? { signal: input.ctx.signal } : {}),
        ctx: input.ctx,
      });
      const combined = truncateCombined(testResult.stdout, testResult.stderr);
      rawChunks.push(combined);
      diagnostics.push(
        ...parseVitestDiagnostics(combined, input.workspaceRoot),
      );
    }
  }

  const summary = summarizeDiagnostics({
    diagnostics,
    ...(typecheckResult ? { typecheck: typecheckResult } : {}),
    ...(testResult ? { test: testResult } : {}),
    paths: input.paths,
    mode,
  });

  return {
    payload: {
      ...summary,
      paths: [...input.paths],
      ...(rawChunks.length > 0
        ? { rawPreview: rawChunks.join("\n---\n").slice(0, MAX_OUTPUT_CHARS) }
        : {}),
    },
  };
}

export const runDiagnosticsTool: AgentToolDefinition = {
  name: "run_diagnostics",
  description:
    "Run incremental diagnostics on modified files. Uses scoped `tsc --noEmit` " +
    "when tsconfig.json exists; for plain JS/ESM workspaces runs fast " +
    "`node --check` on touched .js/.mjs files instead (never hangs on npx tsc). " +
    "Optionally runs targeted vitest. Returns a compact structured summary " +
    "(file, line, column, message) for the agent self-heal loop. " +
    `Default per-command timeout: ${DEFAULT_TIMEOUT_MS}ms.`,
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      paths: {
        type: "array",
        items: { type: "string" },
        description:
          "Workspace-relative files to focus on (modified files). Empty = project-wide typecheck / default vitest.",
      },
      typecheck: {
        type: "boolean",
        description:
          "Run type/syntax checks (default true). Auto-selects tsc vs node --check.",
      },
      test: {
        type: "boolean",
        description:
          "Run targeted vitest on related test files (default true when paths look like tests, else false)",
      },
      timeoutMs: {
        type: "integer",
        minimum: 1_000,
        maximum: 300_000,
        description: `Per-command timeout in ms (default ${DEFAULT_TIMEOUT_MS})`,
      },
    },
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const paths: string[] = [];
    if (Array.isArray(args.paths)) {
      for (const item of args.paths) {
        if (typeof item !== "string") {
          return {
            ok: false,
            isError: true,
            content: "paths must be an array of strings",
          };
        }
        try {
          paths.push(assertWorkspaceRelative(item));
        } catch (error) {
          return {
            ok: false,
            isError: true,
            content: error instanceof Error ? error.message : String(error),
          };
        }
      }
    }

    for (const path of paths) {
      const decision = evaluateCodingToolCall(
        { tool: "get_context", path },
        ctx.policy,
        { rules: ctx.permissionRules },
      );
      if (decision.decision !== "allow") {
        return {
          ok: false,
          isError: true,
          content: policyErrorContent(decision),
          data: { decision: decision.decision, reason: decision.reason, path },
        };
      }
    }

    const typecheck = args.typecheck !== false;
    const testDefault = paths.some(isTestPath);
    const test = typeof args.test === "boolean" ? args.test : testDefault;
    const timeoutMs =
      typeof args.timeoutMs === "number" &&
      Number.isInteger(args.timeoutMs) &&
      args.timeoutMs >= 1_000
        ? Math.min(args.timeoutMs, 300_000)
        : DEFAULT_TIMEOUT_MS;

    if (!typecheck && !test) {
      return {
        ok: false,
        isError: true,
        content: "run_diagnostics requires typecheck and/or test to be enabled",
      };
    }

    try {
      const { payload } = await runIncrementalDiagnostics({
        workspaceRoot: ctx.workspaceRoot,
        paths,
        typecheck,
        test,
        timeoutMs,
        ctx,
      });
      return {
        ok: payload.ok,
        isError: !payload.ok,
        content: JSON.stringify(payload, null, 2),
        data: payload as unknown as Record<string, unknown>,
        verification: {
          ok: payload.ok,
          summary: payload.summary.split("\n")[0] ?? payload.summary,
          exitCode: payload.ok ? 0 : 1,
        },
      };
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }
  },
};
