/**
 * Deterministic Verification Gate (`runWorkspaceVerification` / DiffVerifier).
 *
 * Fast, bounded post-edit checks:
 * - git diff / changed-file summary (workspace file-diff fallback)
 * - automatic `tsc --noEmit` when tsconfig.json exists (offline local tsc only)
 * - targeted/project tests when configured or auto-detected
 *
 * Zero LLM cost. Strict timeouts. Never falls back to `npx` (hang risk).
 *
 * V9-1: resolve `tsc` from workspace → explicit `tscBinPath` →
 * `extraReadOnlyBinDirs` → host Project OS `node_modules`, and inject
 * `--test-timeout` for `node --test` so unsettled promises fail fast.
 */

import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  type Dirent,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { analyzeCommandTimeout } from "../../harness/hang-diagnostics.js";
import { resolveProjectOsPackageRoot } from "../../harness/sandbox-toolchain.js";
import { checkSourceSyntax } from "../multi-file-transaction.js";
import {
  parseNodeCheckDiagnostics,
  parseTscDiagnostics,
  parseVitestDiagnostics,
  resolveNodeCheckTarget,
} from "../tools/diagnostics.js";
import { listChangedFilesFromGit } from "../tools/select-impacted-tests.js";
import type {
  DiffSummary,
  RunWorkspaceVerificationOptions,
  VerificationCommandRunner,
  VerificationReport,
  VerificationTestFailure,
  VerificationTypecheckError,
} from "./types.js";
import {
  digestVerificationCommands,
  sharedWorkspaceVerificationCache,
  workspaceVerificationFingerprints,
} from "./verification-cache.js";

/** Runtime JS/TS source extensions that need post-edit verification. */
const RUNTIME_SOURCE_RE = /\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/iu;

function isRuntimeSourcePath(path: string): boolean {
  return RUNTIME_SOURCE_RE.test(path);
}

function isPlainJsPath(path: string): boolean {
  return /\.(?:[cm]?js)$/iu.test(path);
}

export const DEFAULT_VERIFICATION_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_DIFF_CHARS = 48_000;
/** Default `node --test` per-test timeout injected by the verifier (V9-1). */
export const DEFAULT_NODE_TEST_TIMEOUT_MS = 15_000;

function truncate(text: string, maxChars: number): {
  text: string;
  truncated: boolean;
} {
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text: `${text.slice(0, maxChars)}\n…[truncated]`,
    truncated: true,
  };
}

function isGitRepo(workspaceRoot: string): boolean {
  try {
    const out = execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 5_000,
    });
    return out.trim() === "true";
  } catch {
    return false;
  }
}

/**
 * V11-1: true when `git status --porcelain` reports any change (tracked
 * modifications, staged, or untracked). Used so postEditVerifier fires even
 * when edits came from `bash` (sed/heredoc) without edit_file fileDiffs.
 */
export function workspaceHasUncommittedChanges(
  workspaceRoot: string,
): boolean {
  if (!isGitRepo(workspaceRoot)) return false;
  try {
    const out = execFileSync("git", ["status", "--porcelain"], {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

/** Lightweight path → `mtimeMs:size` fingerprint for non-git temp workspaces. */
export type WorkspaceFileFingerprint = ReadonlyMap<string, string>;

const SNAPSHOT_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".projectos",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".next",
  ".cache",
]);

const DEFAULT_SNAPSHOT_MAX_FILES = 4_000;
/** Content-hash files at or under this size so same-size edits still flip. */
const SNAPSHOT_CONTENT_HASH_MAX_BYTES = 256_000;

function fingerprintFile(absolutePath: string, mtimeMs: number, size: number): string {
  const base = `${mtimeMs}:${size}`;
  if (size > SNAPSHOT_CONTENT_HASH_MAX_BYTES) return base;
  try {
    const body = readFileSync(absolutePath);
    const digest = createHash("sha1").update(body).digest("hex").slice(0, 16);
    return `${base}:${digest}`;
  } catch {
    return base;
  }
}

/**
 * V12-2: shallow-walk workspace files into a mtime/size fingerprint map.
 * Skips heavy/ignored dirs. Used when git porcelain is unavailable (pure
 * temp dirs used by large-repo fixtures such as schema-migration-v2).
 */
export function snapshotWorkspaceFiles(
  workspaceRoot: string,
  options: { maxFiles?: number } = {},
): WorkspaceFileFingerprint {
  const maxFiles = options.maxFiles ?? DEFAULT_SNAPSHOT_MAX_FILES;
  const out = new Map<string, string>();
  const root = resolve(workspaceRoot);

  const walk = (dir: string): void => {
    if (out.size >= maxFiles) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.size >= maxFiles) return;
      const name = String(entry.name);
      if (name === "." || name === "..") continue;
      if (SNAPSHOT_SKIP_DIRS.has(name)) continue;
      const absolute = join(dir, name);
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      try {
        const st = statSync(absolute);
        if (!st.isFile()) continue;
        const rel = relative(root, absolute).replace(/\\/g, "/");
        if (!rel || rel.startsWith("..")) continue;
        out.set(
          rel,
          fingerprintFile(absolute, Number(st.mtimeMs), Number(st.size)),
        );
      } catch {
        // ignore unreadable / raced paths
      }
    }
  };

  walk(root);
  return out;
}

export function workspaceFingerprintChanged(
  baseline: WorkspaceFileFingerprint,
  current: WorkspaceFileFingerprint,
): boolean {
  if (baseline.size !== current.size) return true;
  for (const [path, fp] of current) {
    if (baseline.get(path) !== fp) return true;
  }
  for (const path of baseline.keys()) {
    if (!current.has(path)) return true;
  }
  return false;
}

/**
 * V12-2: detect workspace mutations from git porcelain when available,
 * otherwise compare against a pre-run mtime/size fingerprint so pure-bash
 * edits in non-git temp workspaces still arm postEditVerifier.
 */
export function workspaceHasChangesSince(
  workspaceRoot: string,
  baseline: WorkspaceFileFingerprint | null | undefined,
): boolean {
  if (isGitRepo(workspaceRoot)) {
    return workspaceHasUncommittedChanges(workspaceRoot);
  }
  if (!baseline) return false;
  return workspaceFingerprintChanged(
    baseline,
    snapshotWorkspaceFiles(workspaceRoot),
  );
}

const NESTED_PACKAGE_DIRS = ["packages", "apps", "services", "libs"] as const;

/**
 * Discover tsconfig projects: prefer root tsconfig.json /
 * tsconfig.build.json, else shallow-scan packages|apps|services|libs
 * child tsconfig.json files.
 */
export function discoverWorkspaceTsconfigProjects(
  workspaceRoot: string,
): string[] {
  if (existsSync(join(workspaceRoot, "tsconfig.json"))) {
    return ["tsconfig.json"];
  }
  if (existsSync(join(workspaceRoot, "tsconfig.build.json"))) {
    return ["tsconfig.build.json"];
  }
  const projects: string[] = [];
  for (const dir of NESTED_PACKAGE_DIRS) {
    const base = join(workspaceRoot, dir);
    if (!existsSync(base)) continue;
    let entries: Array<{ name: string; isDirectory: () => boolean }>;
    try {
      entries = readdirSync(base, { withFileTypes: true }).map((entry) => ({
        name: String(entry.name),
        isDirectory: () => entry.isDirectory(),
      }));
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const rel = join(dir, entry.name, "tsconfig.json");
      if (existsSync(join(workspaceRoot, rel))) {
        projects.push(rel.replace(/\\/g, "/"));
      }
    }
  }
  return projects;
}

export function hasWorkspaceTsconfigProjects(workspaceRoot: string): boolean {
  return discoverWorkspaceTsconfigProjects(workspaceRoot).length > 0;
}

function collectGitUnifiedDiff(
  workspaceRoot: string,
  maxChars: number,
): { unifiedDiff: string; truncated: boolean } {
  const chunks: string[] = [];
  try {
    const unstaged = execFileSync("git", ["diff", "--no-ext-diff"], {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15_000,
      maxBuffer: maxChars + 8_192,
    });
    if (unstaged.trim()) chunks.push(unstaged);
  } catch {
    // ignore — empty / binary / too large
  }
  try {
    const staged = execFileSync(
      "git",
      ["diff", "--cached", "--no-ext-diff"],
      {
        cwd: workspaceRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 15_000,
        maxBuffer: maxChars + 8_192,
      },
    );
    if (staged.trim()) chunks.push(staged);
  } catch {
    // ignore
  }
  // Untracked files: show as /dev/null → file additions when small enough.
  try {
    const untracked = execFileSync(
      "git",
      ["ls-files", "--others", "--exclude-standard"],
      {
        cwd: workspaceRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 10_000,
      },
    );
    for (const rel of untracked.split("\n").map((l) => l.trim()).filter(Boolean)) {
      try {
        const body = readFileSync(join(workspaceRoot, rel), "utf8");
        if (body.length > 32_000) {
          chunks.push(`--- /dev/null\n+++ b/${rel}\n@@ (untracked, omitted large file) @@\n`);
          continue;
        }
        const lines = body.split("\n");
        const numbered = lines.map((line) => `+${line}`).join("\n");
        chunks.push(
          `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${lines.length} @@\n${numbered}\n`,
        );
      } catch {
        chunks.push(`--- /dev/null\n+++ b/${rel}\n@@ (untracked, unreadable) @@\n`);
      }
    }
  } catch {
    // ignore
  }
  const truncated = truncate(chunks.join("\n"), maxChars);
  return { unifiedDiff: truncated.text, truncated: truncated.truncated };
}

export function collectDiffSummary(input: {
  workspaceRoot: string;
  fallbackDiffs?: readonly { path: string; diff: string }[];
  maxDiffChars?: number;
}): DiffSummary {
  const maxChars = input.maxDiffChars ?? DEFAULT_MAX_DIFF_CHARS;
  if (isGitRepo(input.workspaceRoot)) {
    let changedFiles: string[] = [];
    try {
      changedFiles = listChangedFilesFromGit(input.workspaceRoot);
    } catch {
      changedFiles = [];
    }
    const { unifiedDiff, truncated } = collectGitUnifiedDiff(
      input.workspaceRoot,
      maxChars,
    );
    return {
      changedFiles,
      unifiedDiff,
      truncated,
      source: "git",
    };
  }

  const fallback = input.fallbackDiffs ?? [];
  const changedFiles = [
    ...new Set(fallback.map((d) => d.path.replace(/\\/g, "/"))),
  ].sort();
  const joined = fallback
    .map((d) => {
      const header = d.diff.includes("---")
        ? d.diff
        : `--- a/${d.path}\n+++ b/${d.path}\n${d.diff}`;
      return header;
    })
    .join("\n");
  const { text, truncated } = truncate(joined, maxChars);
  return {
    changedFiles,
    unifiedDiff: text,
    truncated,
    source: "workspace_fallback",
  };
}

function isUsableTscPath(path: string): boolean {
  try {
    // existsSync + stat follow symlinks; accept real files and resolved shims.
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

function tscInvocationForPath(tscPath: string): {
  command: string;
  prefixArgs: string[];
} {
  // Prefer `node <tsc.js>` so shebang / Windows shims are irrelevant.
  return { command: process.execPath, prefixArgs: [resolve(tscPath)] };
}

function collectTscCandidatesFromBinDir(binDir: string): string[] {
  const absolute = resolve(binDir);
  // Prefer the real typescript package entry over `.bin/tsc` shims (V19).
  return [
    join(absolute, "..", "typescript", "bin", "tsc"),
    join(absolute, "tsc"),
  ];
}

/**
 * V19: Reject obvious fake/stub `tsc` helpers that just print `"1"` / `"ok"`
 * so agents never burn turns hunting a broken compiler shim.
 */
export function isFakeTscStub(tscPath: string): boolean {
  try {
    const body = readFileSync(tscPath, "utf8");
    const compact = body
      .replace(/^#!.*$/mu, "")
      .replace(/\/\*[\s\S]*?\*\//gu, "")
      .replace(/(^|[^:])\/\/.*$/gmu, "$1")
      .trim();
    if (!compact) return true;
    if (/^(?:echo\s+(?:ok|1|true)|console\.log\(\s*(?:1|'ok'|"ok"|`ok`)\s*\))\s*;?\s*$/iu.test(compact)) {
      return true;
    }
    // Extremely short shell stubs with no typescript reference.
    if (
      compact.length < 80 &&
      /echo\s+(?:ok|1|true)/iu.test(compact) &&
      !/typescript/iu.test(compact)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Resolve an offline-local `tsc` for DiffVerifier.
 *
 * Order (V9-1):
 * (a) workspace `node_modules` (`.bin/tsc` + `typescript/bin/tsc`)
 * (b) explicit `tscBinPath`
 * (c) `tsc` inside any `extraReadOnlyBinDirs`
 * (d) host Project OS package `node_modules` resolved from this module
 */
export function resolveVerificationTsc(
  workspaceRoot: string,
  options: {
    tscBinPath?: string;
    extraReadOnlyBinDirs?: readonly string[];
  } = {},
): { command: string; prefixArgs: string[] } | null {
  const candidates: string[] = [];

  // (a) workspace-local
  candidates.push(
    join(workspaceRoot, "node_modules", "typescript", "bin", "tsc"),
    join(workspaceRoot, "node_modules", ".bin", "tsc"),
    join(workspaceRoot, "..", "node_modules", "typescript", "bin", "tsc"),
    // Project OS monorepo fixtures under evals/tasks/…
    join(
      workspaceRoot,
      "..",
      "..",
      "..",
      "node_modules",
      "typescript",
      "bin",
      "tsc",
    ),
    join(
      workspaceRoot,
      "..",
      "..",
      "..",
      "..",
      "node_modules",
      "typescript",
      "bin",
      "tsc",
    ),
  );

  // (b) explicit override
  if (options.tscBinPath?.trim()) {
    candidates.push(resolve(options.tscBinPath.trim()));
  }

  // (c) extra host bin dirs
  for (const dir of options.extraReadOnlyBinDirs ?? []) {
    if (!dir?.trim()) continue;
    candidates.push(...collectTscCandidatesFromBinDir(dir.trim()));
  }

  // (d) Project OS package toolchain from harness module path
  const packageRoot = resolveProjectOsPackageRoot({
    startDirs: [
      workspaceRoot,
      process.cwd(),
      dirname(fileURLToPath(import.meta.url)),
    ],
  });
  if (packageRoot) {
    candidates.push(
      join(packageRoot, "node_modules", "typescript", "bin", "tsc"),
      join(packageRoot, "node_modules", ".bin", "tsc"),
    );
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const absolute = resolve(candidate);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    if (!isUsableTscPath(absolute)) continue;
    if (isFakeTscStub(absolute)) continue;
    return tscInvocationForPath(absolute);
  }
  return null;
}

function resolveTsconfigArg(workspaceRoot: string): string {
  const projects = discoverWorkspaceTsconfigProjects(workspaceRoot);
  return projects[0] ?? ".";
}

/**
 * Ensure `node --test` argv includes `--test-timeout=<ms>` so unsettled
 * promises fail fast instead of hanging until the outer wall-clock kill.
 */
export function ensureNodeTestTimeout(
  argv: readonly string[],
  timeoutMs: number = DEFAULT_NODE_TEST_TIMEOUT_MS,
): string[] {
  const out = [...argv];
  const testIdx = out.indexOf("--test");
  if (testIdx < 0) return out;
  if (
    out.some(
      (arg) => arg === "--test-timeout" || arg.startsWith("--test-timeout="),
    )
  ) {
    return out;
  }
  out.splice(testIdx + 1, 0, `--test-timeout=${Math.max(1, timeoutMs)}`);
  return out;
}

/** V20: discover root-level `*.test.{js,mjs,cjs}` / `test-*.{js,mjs,cjs}`. */
function listRootJsTestFiles(workspaceRoot: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(workspaceRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = String(entry.name);
    if (/\.test\.(?:[cm]?js)$/iu.test(name) || /^test-.*\.(?:[cm]?js)$/iu.test(name)) {
      out.push(name);
    }
  }
  return out.sort();
}

/**
 * True when a changed JS runtime file looks like an HTTP/SSE server that
 * needs behavioral verification beyond `node --check`.
 */
export function looksLikeHttpSseServerSource(source: string): boolean {
  return (
    /\btext\/event-stream\b/i.test(source) ||
    /\bevent-stream\b/i.test(source) ||
    /\bcreateServer\b/.test(source) ||
    /\bhttp\.createServer\b/.test(source) ||
    /\/api\/events\b/.test(source) ||
    /pathname\s*===\s*["']\/events["']/.test(source)
  );
}

export function autoDetectTestCommand(
  workspaceRoot: string,
  options: { testTimeoutMs?: number } = {},
): string[] | null {
  const testTimeoutMs = options.testTimeoutMs ?? DEFAULT_NODE_TEST_TIMEOUT_MS;
  if (existsSync(join(workspaceRoot, "test.ts"))) {
    return ensureNodeTestTimeout(
      [
        process.execPath,
        "--experimental-strip-types",
        "--test",
        "test.ts",
      ],
      testTimeoutMs,
    );
  }
  if (existsSync(join(workspaceRoot, "test.mjs"))) {
    return ensureNodeTestTimeout(
      [process.execPath, "--test", "test.mjs"],
      testTimeoutMs,
    );
  }
  if (existsSync(join(workspaceRoot, "test.js"))) {
    return ensureNodeTestTimeout(
      [process.execPath, "--test", "test.js"],
      testTimeoutMs,
    );
  }

  // V20: `*.test.{js,mjs,cjs}` at workspace root.
  const jsTests = listRootJsTestFiles(workspaceRoot);
  if (jsTests.length > 0) {
    return ensureNodeTestTimeout(
      [process.execPath, "--test", ...jsTests],
      testTimeoutMs,
    );
  }

  const pkgPath = join(workspaceRoot, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        scripts?: Record<string, string>;
      };
      const testScript = pkg.scripts?.test?.trim();
      if (testScript) {
        // Prefer direct node --test / vitest forms; avoid npm (network hooks).
        if (/\bnode\b/.test(testScript) && /--test\b/.test(testScript)) {
          return ["bash", "-lc", testScript];
        }
        if (/\bvitest\b/.test(testScript)) {
          const localVitest = join(
            workspaceRoot,
            "node_modules",
            "vitest",
            "vitest.mjs",
          );
          if (existsSync(localVitest)) {
            return [process.execPath, localVitest, "run", "--reporter=verbose"];
          }
        }
        // Last resort: run package.json test via bash (offline fixtures).
        if (!/\bnpx\b/.test(testScript) && !/\bnpm\s+install\b/.test(testScript)) {
          return ["bash", "-lc", testScript];
        }
      }
    } catch {
      // ignore
    }
  }

  const localVitest = join(workspaceRoot, "node_modules", "vitest", "vitest.mjs");
  if (existsSync(localVitest)) {
    return [process.execPath, localVitest, "run", "--reporter=verbose"];
  }
  return null;
}

export const defaultVerificationCommandRunner: VerificationCommandRunner =
  async ({ workspaceRoot, command, args, timeoutMs, signal }) => {
    const started = Date.now();
    return await new Promise((resolve) => {
      const child = spawn(command, [...args], {
        cwd: workspaceRoot,
        env: { ...process.env, CI: "1", NO_COLOR: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      let timedOut = false;

      const finish = (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        resolve({
          exitCode,
          stdout,
          stderr,
          durationMs: Date.now() - started,
          ...(timedOut ? { timedOut: true } : {}),
        });
      };

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        finish(null);
      }, timeoutMs);

      const onAbort = () => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        finish(null);
      };
      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }

      child.stdout?.on("data", (chunk: Buffer | string) => {
        stdout += String(chunk);
        if (stdout.length > 200_000) stdout = stdout.slice(0, 200_000);
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += String(chunk);
        if (stderr.length > 200_000) stderr = stderr.slice(0, 200_000);
      });
      child.on("error", () => {
        clearTimeout(timer);
        finish(1);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        finish(code);
      });
    });
  };

function toTypecheckErrors(
  output: string,
  workspaceRoot: string,
): VerificationTypecheckError[] {
  return parseTscDiagnostics(output, workspaceRoot)
    .filter((d) => d.severity === "error")
    .map((d) => ({
      path: d.path,
      line: d.line,
      column: d.column,
      ...(d.code ? { code: d.code } : {}),
      message: d.message,
      severity: d.severity,
    }));
}

function toTestFailures(
  output: string,
  workspaceRoot: string,
): VerificationTestFailure[] {
  const fromVitest = parseVitestDiagnostics(output, workspaceRoot)
    .filter((d) => d.severity === "error")
    .map((d) => ({
      path: d.path,
      line: d.line,
      message: d.message,
      raw: `${d.path}:${d.line}: ${d.message}`,
    }));
  if (fromVitest.length > 0) return fromVitest;

  // node:test failure heuristics
  const failures: VerificationTestFailure[] = [];
  const failBlock =
    /not ok\s+\d+\s+-\s+(?<name>.+)$/gmu;
  let match: RegExpExecArray | null;
  while ((match = failBlock.exec(output)) !== null) {
    const name = match.groups?.name?.trim();
    failures.push({
      ...(name ? { name } : {}),
      message: name || "test failed",
      raw: match[0],
    });
  }
  if (failures.length > 0) return failures;

  // Generic: non-zero exit with stderr/stdout snippet
  const snippet = output.trim().slice(0, 1_500);
  if (snippet) {
    return [{ message: "Tests failed", raw: snippet }];
  }
  return [{ message: "Tests failed (non-zero exit, empty output)" }];
}

/**
 * Run the deterministic verification gate and return a structured report.
 */
export async function runWorkspaceVerification(
  options: RunWorkspaceVerificationOptions,
): Promise<VerificationReport> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_VERIFICATION_TIMEOUT_MS;
  const maxDiffChars = options.maxDiffChars ?? DEFAULT_MAX_DIFF_CHARS;
  const runner = options.runner ?? defaultVerificationCommandRunner;
  const notes: string[] = [];
  // Injectable runners are almost always unit tests asserting every spawn —
  // keep cache opt-in for those. Production (default runner) caches by default.
  const cacheEnabled =
    options.verificationCache ?? options.runner === undefined;
  const cache = options.cache ?? sharedWorkspaceVerificationCache;

  const diffSummary = collectDiffSummary({
    workspaceRoot: options.workspaceRoot,
    ...(options.fallbackDiffs ? { fallbackDiffs: options.fallbackDiffs } : {}),
    maxDiffChars,
  });

  const typecheckErrors: VerificationTypecheckError[] = [];
  const testFailures: VerificationTestFailure[] = [];
  let typecheckSkipped = false;
  let testsSkipped = false;

  const wantTypecheck = options.typecheck !== false;
  const wantTestsEarly = options.runTests !== false;
  const tsProjects = discoverWorkspaceTsconfigProjects(options.workspaceRoot);
  const hasTsconfig = tsProjects.length > 0;

  // V17: before spending wall-clock on tsc/tests, reuse a prior identical
  // passing check when the workspace fingerprint is unchanged.
  if (cacheEnabled) {
    const { fingerprintDigest } = workspaceVerificationFingerprints(
      options.workspaceRoot,
    );
    const commandDigest = digestVerificationCommands({
      typecheck: wantTypecheck,
      runTests: wantTestsEarly,
      ...(options.testCommand ? { testCommand: options.testCommand } : {}),
      ...(tsProjects.length > 0 ? { tscProjects: tsProjects } : {}),
    });
    const cached = cache.lookup({
      workspaceRoot: options.workspaceRoot,
      fingerprintDigest,
      commandDigest,
    });
    if (cached) {
      return {
        ...cached,
        // Refresh diff summary for the caller; keep cache-hit notes/skip flags.
        diffSummary,
        durationMs: Date.now() - started,
      };
    }
  }

  if (wantTypecheck && hasTsconfig) {
    // Production never falls back to `npx tsc` (hang risk). Injectable test
    // runners may still receive a synthetic `tsc` argv when no local binary
    // exists so unit tests can stub compiler output.
    const tsc =
      resolveVerificationTsc(options.workspaceRoot, {
        ...(options.tscBinPath ? { tscBinPath: options.tscBinPath } : {}),
        ...(options.extraReadOnlyBinDirs
          ? { extraReadOnlyBinDirs: options.extraReadOnlyBinDirs }
          : {}),
      }) ??
      (options.runner
        ? { command: "tsc", prefixArgs: [] as string[] }
        : null);
    if (!tsc) {
      typecheckSkipped = true;
      notes.push(
        "tsc unavailable locally (refusing npx fallback to avoid hangs); skipped typecheck",
      );
    } else {
      // Root tsconfig first (covers multi-package solution-style repos).
      // When only nested package tsconfigs exist, typecheck each.
      const projects =
        tsProjects.length > 0
          ? tsProjects
          : [resolveTsconfigArg(options.workspaceRoot)];
      for (const project of projects) {
        const result = await runner({
          workspaceRoot: options.workspaceRoot,
          command: tsc.command,
          args: [
            ...tsc.prefixArgs,
            "--noEmit",
            "--pretty",
            "false",
            "-p",
            project,
          ],
          timeoutMs,
          ...(options.signal ? { signal: options.signal } : {}),
        });
        const combined = [result.stdout, result.stderr]
          .filter(Boolean)
          .join("\n");
        if (result.timedOut) {
          notes.push(
            `tsc -p ${project} timed out after ${timeoutMs}ms; partial output:\n${combined.slice(0, 800)}`,
          );
          typecheckErrors.push({
            path: project,
            line: 1,
            column: 1,
            code: "TIMEOUT",
            message: `tsc --noEmit timed out after ${timeoutMs}ms`,
            severity: "error",
          });
        } else if ((result.exitCode ?? 1) !== 0) {
          const parsed = toTypecheckErrors(combined, options.workspaceRoot);
          if (parsed.length > 0) {
            typecheckErrors.push(...parsed);
          } else {
            typecheckErrors.push({
              path: project,
              line: 1,
              column: 1,
              message:
                combined.trim().slice(0, 800) ||
                `tsc --noEmit -p ${project} failed`,
              severity: "error",
            });
          }
        }
      }
    }
  } else if (wantTypecheck && !hasTsconfig) {
    // V19/V20: JS/ESM runtime repos (no tsconfig) still need syntax verification
    // via `node --check` on touched `.js`/`.mjs`/`.cjs` (+ in-process parse).
    // Syntax-only success is NOT full behavioral verification — see
    // `behavioralIncomplete` below when no workspace tests ran.
    const jsTargets = [
      ...new Set(
        (diffSummary.changedFiles.length > 0
          ? diffSummary.changedFiles
          : listChangedFilesFromGit(options.workspaceRoot)
        ).filter((path) => isPlainJsPath(path) && isRuntimeSourcePath(path)),
      ),
    ].slice(0, 20);

    if (jsTargets.length === 0) {
      typecheckSkipped = true;
      notes.push(
        "typecheck skipped: no tsconfig.json and no changed .js/.mjs/.cjs for node --check",
      );
    } else {
      notes.push(
        `js syntax check: node --check on ${jsTargets.length} changed runtime file(s)`,
      );
      for (const rel of jsTargets) {
        const absolute = join(options.workspaceRoot, rel);
        if (!existsSync(absolute)) continue;
        let source = "";
        try {
          source = readFileSync(absolute, "utf8");
        } catch (error) {
          typecheckErrors.push({
            path: rel,
            line: 1,
            column: 1,
            code: "READ",
            message: error instanceof Error ? error.message : String(error),
            severity: "error",
          });
          continue;
        }
        if (looksLikeHttpSseServerSource(source)) {
          notes.push(
            `http/sse server source detected: ${rel} — node --check alone is not behavioral verification`,
          );
        }
        const syntaxError = checkSourceSyntax(rel, source);
        if (syntaxError) {
          typecheckErrors.push({
            path: rel,
            line: 1,
            column: 1,
            code: "SYNTAX",
            message: syntaxError,
            severity: "error",
          });
          continue;
        }
        const target = resolveNodeCheckTarget({
          workspaceRoot: options.workspaceRoot,
          relativePath: rel,
        });
        try {
          const result = await runner({
            workspaceRoot: options.workspaceRoot,
            command: process.execPath,
            args: ["--check", target.checkPath],
            timeoutMs: Math.min(timeoutMs, 8_000),
            ...(options.signal ? { signal: options.signal } : {}),
          });
          const combined = [result.stdout, result.stderr]
            .filter(Boolean)
            .join("\n");
          if (result.timedOut) {
            typecheckErrors.push({
              path: rel,
              line: 1,
              column: 1,
              code: "TIMEOUT",
              message: `node --check timed out`,
              severity: "error",
            });
          } else if ((result.exitCode ?? 1) !== 0) {
            const parsed = parseNodeCheckDiagnostics(
              combined,
              options.workspaceRoot,
              rel,
            );
            if (parsed.length > 0) {
              for (const d of parsed) {
                typecheckErrors.push({
                  path: rel,
                  line: d.line,
                  column: d.column,
                  ...(d.code ? { code: d.code } : {}),
                  message: d.message,
                  severity: "error",
                });
              }
            } else {
              typecheckErrors.push({
                path: rel,
                line: 1,
                column: 1,
                code: "SYNTAX",
                message:
                  combined.trim().slice(0, 800) ||
                  `node --check failed for ${rel}`,
                severity: "error",
              });
            }
          }
        } finally {
          target.cleanup?.();
        }
      }
    }
  } else {
    typecheckSkipped = true;
  }

  const wantTests = options.runTests !== false;
  const rawTestArgv =
    options.testCommand && options.testCommand.length > 0
      ? [...options.testCommand]
      : wantTests
        ? autoDetectTestCommand(options.workspaceRoot, {
            testTimeoutMs: Math.min(timeoutMs, DEFAULT_NODE_TEST_TIMEOUT_MS),
          })
        : null;
  const testArgv =
    rawTestArgv && rawTestArgv.length > 0
      ? ensureNodeTestTimeout(
          rawTestArgv,
          Math.min(timeoutMs, DEFAULT_NODE_TEST_TIMEOUT_MS),
        )
      : null;

  if (wantTests && testArgv && testArgv.length > 0) {
    const [command, ...args] = testArgv;
    const result = await runner({
      workspaceRoot: options.workspaceRoot,
      command: command!,
      args,
      timeoutMs,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const combined = [result.stdout, result.stderr].filter(Boolean).join("\n");
    if (result.timedOut) {
      const partial = combined.trim().slice(0, 1_500);
      // V9-3 glue: surface WHICH test hung when partial TAP/vitest output allows.
      const hang = analyzeCommandTimeout(
        testArgv.join(" "),
        result.stdout ?? "",
        result.stderr ?? "",
        timeoutMs,
      );
      const hangBlock =
        hang.unfinishedTest || hang.lastStartedTest
          ? `\n${hang.diagnosticBlock}`
          : "";
      if (hangBlock) {
        notes.push(
          `hang diagnostic: unfinished=${hang.unfinishedTest ?? hang.lastStartedTest}`,
        );
      }
      notes.push(
        `tests timed out after ${timeoutMs}ms` +
          (partial ? `; partial output:\n${partial}` : "") +
          hangBlock,
      );
      testFailures.push({
        message: `tests timed out after ${timeoutMs}ms`,
        raw: (partial || combined.slice(0, 800)) + hangBlock,
      });
    } else if ((result.exitCode ?? 1) !== 0) {
      testFailures.push(...toTestFailures(combined, options.workspaceRoot));
    }
  } else if (wantTests) {
    testsSkipped = true;
    notes.push("tests skipped: no testCommand configured and none auto-detected");
  } else {
    testsSkipped = true;
  }

  // V19: do not treat "everything skipped" as a green DiffVerifier pass when
  // runtime source files changed — force a failure so the model must verify.
  const runtimeSourcesChanged = diffSummary.changedFiles.some((path) =>
    isRuntimeSourcePath(path),
  );
  if (
    runtimeSourcesChanged &&
    typecheckSkipped &&
    testsSkipped &&
    typecheckErrors.length === 0 &&
    testFailures.length === 0
  ) {
    testFailures.push({
      message:
        "DiffVerifier: runtime source changed but no tsconfig/tests/node --check targets were available — re-run end-to-end verification (HTTP + SSE + shutdown) before finishing",
      raw: diffSummary.changedFiles.filter((p) => isRuntimeSourcePath(p)).join(", "),
    });
    notes.push(
      "verification incomplete: source edited without executable checks",
    );
  }

  const jsSyntaxOnly =
    !hasTsconfig &&
    !typecheckSkipped &&
    testsSkipped &&
    typecheckErrors.length === 0 &&
    testFailures.length === 0 &&
    runtimeSourcesChanged &&
    notes.some((n) => /js syntax check|node --check/i.test(n));

  // V20: `node --check` alone is not full behavioral verification for JS/ESM
  // workspaces. Keep syntax pass green for repair gating, but flag incomplete
  // so the loop injects a bounded runtime-probe nudge.
  const behavioralIncomplete = jsSyntaxOnly;
  if (behavioralIncomplete) {
    notes.push(
      "behavioral verification incomplete: node --check alone is not sufficient — run workspace tests or one consolidated HTTP+SSE+shutdown probe after the final edit",
    );
  }

  const passed = typecheckErrors.length === 0 && testFailures.length === 0;

  const report: VerificationReport = {
    passed,
    typecheckErrors,
    testFailures,
    diffSummary,
    durationMs: Date.now() - started,
    ...(typecheckSkipped ? { typecheckSkipped: true } : {}),
    ...(testsSkipped ? { testsSkipped: true } : {}),
    ...(behavioralIncomplete ? { behavioralIncomplete: true } : {}),
    ...(notes.length > 0 ? { notes } : {}),
  };

  // V17: remember passing results so DiffVerifier → Best-of-N (or repeated
  // identical bash/tsc) can skip when the workspace stays byte-identical.
  if (cacheEnabled && report.passed) {
    const { fingerprintDigest } = workspaceVerificationFingerprints(
      options.workspaceRoot,
    );
    const commandDigest = digestVerificationCommands({
      typecheck: wantTypecheck,
      runTests: options.runTests !== false,
      ...(options.testCommand ? { testCommand: options.testCommand } : {}),
      ...(tsProjects.length > 0 ? { tscProjects: tsProjects } : {}),
    });
    cache.save(
      {
        workspaceRoot: options.workspaceRoot,
        fingerprintDigest,
        commandDigest,
      },
      report,
    );
  }

  return report;
}

/** Compact one-line summary for repair prompts / events. */
export function formatVerificationReportSummary(
  report: VerificationReport,
): string {
  const parts: string[] = [];
  parts.push(report.passed ? "PASSED" : "FAILED");
  parts.push(
    `files=${report.diffSummary.changedFiles.length}`,
  );
  if (report.typecheckErrors.length > 0) {
    parts.push(`tsc_errors=${report.typecheckErrors.length}`);
  }
  if (report.testFailures.length > 0) {
    parts.push(`test_failures=${report.testFailures.length}`);
  }
  if (report.typecheckSkipped) parts.push("tsc=skipped");
  if (report.testsSkipped) parts.push("tests=skipped");
  parts.push(`${report.durationMs}ms`);
  return parts.join(" ");
}

/** Build a concise repair prompt from a failed VerificationReport. */
export function buildDeterministicRepairPrompt(
  report: VerificationReport,
): string {
  const lines: string[] = [
    "Post-edit verification failed. Fix the exact issues below, then stop only after they are resolved.",
    "",
    `Changed files: ${report.diffSummary.changedFiles.join(", ") || "(none)"}`,
  ];

  if (report.typecheckErrors.length > 0) {
    lines.push("", "Typecheck errors (`tsc --noEmit`):");
    for (const err of report.typecheckErrors.slice(0, 20)) {
      const loc = `${err.path}:${err.line}:${err.column}`;
      const code = err.code ? ` ${err.code}` : "";
      lines.push(`- ${loc}${code}: ${err.message}`);
    }
  }

  if (report.testFailures.length > 0) {
    lines.push("", "Test failures:");
    for (const fail of report.testFailures.slice(0, 20)) {
      const loc = fail.path
        ? `${fail.path}${fail.line ? `:${fail.line}` : ""}`
        : fail.name ?? "test";
      lines.push(`- ${loc}: ${fail.message}`);
    }
  }

  if (report.notes && report.notes.length > 0) {
    lines.push("", "Notes:");
    for (const note of report.notes) lines.push(`- ${note}`);
  }

  lines.push(
    "",
    "Do not restate the whole task. Apply minimal edits that clear these failures, then re-verify.",
  );
  return lines.join("\n");
}
