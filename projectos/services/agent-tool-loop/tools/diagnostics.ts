import { existsSync } from "node:fs";
import { join } from "node:path";

import { runHarnessShell } from "../../harness/run-shell.js";
import { runShellWithDurability } from "../durability/shell-runner.js";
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
  source: "tsc" | "vitest" | "unknown";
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
}

export type DiagnosticsCommandRunner = (input: {
  workspaceRoot: string;
  command: string;
  args: readonly string[];
  timeoutMs: number;
  signal?: AbortSignal;
  ctx: AgentToolExecutionContext;
}) => Promise<DiagnosticsCommandResult>;

const DEFAULT_TIMEOUT_MS = 90_000;
const MAX_DIAGNOSTICS = 80;
const MAX_OUTPUT_CHARS = 24_000;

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

export function summarizeDiagnostics(input: {
  diagnostics: readonly StructuredDiagnostic[];
  typecheck?: DiagnosticsCommandResult;
  test?: DiagnosticsCommandResult;
  paths: readonly string[];
}): {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  diagnostics: StructuredDiagnostic[];
  summary: string;
  typecheck?: {
    exitCode: number | null;
    durationMs: number;
    timedOut?: boolean;
    blocked?: boolean;
  };
  test?: {
    exitCode: number | null;
    durationMs: number;
    timedOut?: boolean;
    blocked?: boolean;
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
  const typecheckFailed =
    input.typecheck !== undefined &&
    (input.typecheck.exitCode === null || input.typecheck.exitCode !== 0);
  const testFailed =
    input.test !== undefined &&
    (input.test.exitCode === null || input.test.exitCode !== 0);
  const ok = !blocked && !timedOut && !typecheckFailed && !testFailed && errorCount === 0;

  const parts: string[] = [];
  parts.push(
    ok
      ? "Diagnostics clean"
      : `Diagnostics found ${errorCount} error(s), ${warningCount} warning(s)`,
  );
  if (input.paths.length > 0) {
    parts.push(`scoped to ${input.paths.length} path(s)`);
  }
  if (blocked) parts.push("command blocked by policy/sandbox");
  if (timedOut) parts.push("command timed out");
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
    ...(input.typecheck
      ? {
          typecheck: {
            exitCode: input.typecheck.exitCode,
            durationMs: input.typecheck.durationMs,
            ...(input.typecheck.timedOut ? { timedOut: true } : {}),
            ...(input.typecheck.blocked ? { blocked: true } : {}),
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

function resolveTypeScriptCommand(workspaceRoot: string): {
  command: string;
  prefixArgs: string[];
} {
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
  return { command: "npx", prefixArgs: ["--yes", "tsc"] };
}

function resolveVitestCommand(workspaceRoot: string): {
  command: string;
  prefixArgs: string[];
} {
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
  return { command: "npx", prefixArgs: ["--yes", "vitest"] };
}

function isTestPath(path: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path);
}

export const defaultDiagnosticsCommandRunner: DiagnosticsCommandRunner = async ({
  workspaceRoot,
  command,
  args,
  timeoutMs,
  signal,
  ctx,
}) => {
  // Prefer AG-08 subprocess watchdog when the live loop armed it.
  if (ctx.durability?.subprocessWatchdog?.enabled) {
    const result = await runShellWithDurability({
      workspaceRoot,
      command,
      args: [...args],
      timeoutMs,
      policyTool: "run_verification",
      ctx: signal ? { ...ctx, signal } : ctx,
      ...(ctx.durability.commandSandbox
        ? { commandSandbox: ctx.durability.commandSandbox }
        : {}),
      watchdog: ctx.durability.subprocessWatchdog,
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
    };
  }

  const result = await runHarnessShell({
    workspaceRoot,
    command: {
      command,
      args: [...args],
      timeoutMs,
    },
    policy: ctx.policy,
    policyTool: "run_verification",
    permissionRules: ctx.permissionRules,
    ...(ctx.sandboxApprovalResolved !== undefined
      ? { sandboxApprovalResolved: ctx.sandboxApprovalResolved }
      : {}),
    ...(ctx.policyAskResolved !== undefined
      ? { policyAskResolved: ctx.policyAskResolved }
      : {}),
    ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
    ...(signal ? { signal } : {}),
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
  };
};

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

  if (input.typecheck) {
    const tsc = resolveTypeScriptCommand(input.workspaceRoot);
    const args = [
      ...tsc.prefixArgs,
      "--noEmit",
      "--pretty",
      "false",
      ...input.paths.filter((path) => /\.[cm]?[jt]sx?$/u.test(path)),
    ];
    // When scoping to files, still prefer project mode if tsconfig exists.
    const hasTsconfig =
      existsSync(join(input.workspaceRoot, "tsconfig.json")) ||
      existsSync(join(input.workspaceRoot, "tsconfig.build.json"));
    const projectArgs =
      hasTsconfig && input.paths.length === 0
        ? [...tsc.prefixArgs, "--noEmit", "--pretty", "false", "-p", "tsconfig.json"]
        : hasTsconfig && input.paths.length > 0
          ? [
              ...tsc.prefixArgs,
              "--noEmit",
              "--pretty",
              "false",
              // Incremental scoped check: still use project for path mapping,
              // then rely on parser + path filter below.
              "-p",
              existsSync(join(input.workspaceRoot, "tsconfig.json"))
                ? "tsconfig.json"
                : "tsconfig.build.json",
            ]
          : args;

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

  if (input.test) {
    const vitest = resolveVitestCommand(input.workspaceRoot);
    const testTargets =
      input.paths.length > 0
        ? input.paths.filter(isTestPath)
        : [];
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

    if (runTargets.length > 0 || input.paths.length === 0) {
      const args = [
        ...vitest.prefixArgs,
        "run",
        "--reporter=verbose",
        ...runTargets,
      ];
      testResult = await runner({
        workspaceRoot: input.workspaceRoot,
        command: vitest.command,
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
    "Run incremental diagnostics on modified files: scoped `tsc --noEmit` " +
    "and/or targeted vitest. Returns a compact structured summary " +
    "(file, line, column, message) for the agent self-heal loop.",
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
        description: "Run TypeScript --noEmit (default true)",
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
