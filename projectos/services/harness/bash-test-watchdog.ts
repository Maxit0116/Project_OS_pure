/**
 * V30 Track B — Smart Test-Hang Watchdog & Bash Mutation / Loop Accounting.
 *
 * 1. Detects test/build commands and enforces short idle + wall hang limits
 *    with process-group cleanup (detached spawn → SIGTERM → SIGKILL).
 * 2. Snapshots git workspace before/after bash to surface bash-bypassed edits.
 * 3. Fingerprints failing test output so identical repeated failures can pivot
 *    the agent instead of burning turns on minor tweaks.
 *
 * Pure helpers + a self-contained watched runner. Wired into the golden `bash`
 * primitive; does not touch the agent tool loop engine.
 */

import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Default no-output idle timeout for detected test/build commands. */
export const DEFAULT_TEST_IDLE_TIMEOUT_MS = 25_000;
/** Default hard wall-clock timeout for detected test/build commands. */
export const DEFAULT_TEST_WALL_TIMEOUT_MS = 45_000;
/** Grace before escalating SIGTERM → SIGKILL on hang kill. */
export const DEFAULT_TEST_KILL_GRACE_MS = 2_000;

const MAX_OUTPUT_BYTES = 512 * 1024;

export type TestHangReason = "idle" | "wall";

export interface TestHangTimeoutOptions {
  /** Override default idle (no-output) timeout. */
  idleTimeoutMs?: number;
  /** Override default hard wall-clock timeout. */
  wallTimeoutMs?: number;
  /**
   * Explicit caller timeout (e.g. bash `timeoutMs`). When shorter than the
   * resolved hang limits, the shorter value wins for both idle and wall.
   */
  callerTimeoutMs?: number;
}

export interface ResolvedTestHangTimeouts {
  /** True when the command looks like a test/build invocation. */
  isTestOrBuild: boolean;
  idleTimeoutMs: number;
  wallTimeoutMs: number;
}

export interface RunWithTestHangWatchdogOptions {
  command: string;
  args?: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Shell command string used for test/build detection (defaults to argv join). */
  detectCommand?: string;
  idleTimeoutMs?: number;
  wallTimeoutMs?: number;
  callerTimeoutMs?: number;
  /** Force hang limits even when the command is not classified as test/build. */
  forceWatchdog?: boolean;
  killGraceMs?: number;
  signal?: AbortSignal;
  maxOutputBytes?: number;
}

export interface TestHangWatchdogResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  output: string;
  durationMs: number;
  timedOut: boolean;
  idleTimedOut: boolean;
  aborted: boolean;
  testHangDetected: boolean;
  hangReason?: TestHangReason;
  /** Actionable diagnostic block when a hang kill fired. */
  hangDiagnostic?: string;
  pid?: number;
  processCleanup: "process-group" | "direct-child-only" | "not_needed" | "failed";
  lingeringPids: number[];
  spawnError?: string;
}

export interface WorkspaceGitSnapshot {
  /** Raw `git status --porcelain` (trimmed). Empty when unavailable. */
  porcelain: string;
  /** Hash of porcelain + `git diff --stat` (empty when unavailable). */
  diffStatHash: string;
  /** Parsed workspace-relative paths from porcelain. */
  paths: string[];
  /** False when not a git repo or git failed (never throws). */
  ok: boolean;
}

export interface BashMutationReport {
  bashEditDetected: boolean;
  mutatedFiles: string[];
  /** True when at least one mutated path looks like source code. */
  sourceEditDetected: boolean;
  beforeOk: boolean;
  afterOk: boolean;
}

const SOURCE_EXT_RE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|swift|rb|php|c|cc|cpp|cxx|h|hh|hpp|hxx|cs|vue|svelte|m|mm)$/iu;

/** Timestamps that thrash between identical failures. */
const TIMESTAMP_RE =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
/** Durations like `123ms`, `1.5s`, `2 min`. */
const DURATION_RE =
  /\b\d+(?:\.\d+)?\s*(?:ms|s|sec|secs|seconds|m|min|minutes)\b/gi;
const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;
const ABS_PATH_RE =
  /(?:\/(?:tmp|var|private|Users|home|opt|var\/folders)\/[^\s:'"]+)/g;
const LINE_COL_RE =
  /(?::\d+:\d+\b)|(?:\(\d+,\s*\d+\))|(?:\bline\s+\d+\b)|(?:\bcol(?:umn)?\s*\d+\b)/gi;
const HEX_ID_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const TEMP_PATH_RE =
  /(?:[A-Za-z]:\\(?:Users|Temp|Windows)\\[^\s:'"]+|\/(?:tmp|var\/folders)\/[^\s:'"]+)/g;

function useProcessGroup(): boolean {
  return process.platform !== "win32";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * True when the shell command looks like a test or typecheck/build runner
 * that can hang on async deadlocks / open handles.
 */
export function isTestOrBuildCommand(command: string): boolean {
  const cmd = command.trim();
  if (!cmd) return false;

  // Package-manager test scripts.
  if (
    /\b(?:npm|pnpm|yarn|bun)\b(?:\s+run)?\s+test\b/i.test(cmd) ||
    /\b(?:npm|pnpm|yarn|bun)\b\s+test\b/i.test(cmd)
  ) {
    return true;
  }

  // Dedicated test runners (JS/TS + polyglot).
  if (
    /\bvitest\b/i.test(cmd) ||
    /\bjest\b/i.test(cmd) ||
    /\bpytest\b/i.test(cmd) ||
    /\bpython(?:3)?\b[^|\n]*\b-m\s+pytest\b/i.test(cmd) ||
    /\bgo\s+test\b/i.test(cmd) ||
    /\bcargo\s+test\b/i.test(cmd) ||
    /\bctest\b/i.test(cmd) ||
    /\bmvn\b[^|\n]*\b(?:test|verify|package|install|compile)\b/i.test(cmd) ||
    /\b(?:gradle|gradlew)\b[^|\n]*\b(?:test|check|build|assemble)\b/i.test(
      cmd,
    ) ||
    /\bmake\b[^|\n]*\b(?:test|check|build|all)\b/i.test(cmd)
  ) {
    return true;
  }

  // Java compile / run commonly used in polyglot verify loops.
  if (/\bjavac\b/i.test(cmd) || /\bjava\b/i.test(cmd)) {
    return true;
  }

  // node --test (possibly with other flags before --test).
  if (/\bnode(?:js)?\b[^|\n]*\s--test\b/i.test(cmd)) {
    return true;
  }

  // Typecheck / TS execution commonly used in verify loops.
  if (/\btsc\b/i.test(cmd) || /\btsx\b/i.test(cmd)) {
    return true;
  }

  return false;
}

/**
 * Resolve idle + wall hang limits for a command. Non-test commands still get
 * resolved numbers (for callers that force the watchdog), but
 * `isTestOrBuild` is false.
 *
 * Respects any explicit shorter caller timeout: both idle and wall are capped
 * by `callerTimeoutMs` when provided.
 */
export function resolveTestHangTimeouts(
  command: string,
  options: TestHangTimeoutOptions = {},
): ResolvedTestHangTimeouts {
  const isTestOrBuild = isTestOrBuildCommand(command);
  let idle = Math.max(
    1,
    Math.floor(options.idleTimeoutMs ?? DEFAULT_TEST_IDLE_TIMEOUT_MS),
  );
  let wall = Math.max(
    1,
    Math.floor(options.wallTimeoutMs ?? DEFAULT_TEST_WALL_TIMEOUT_MS),
  );
  if (idle > wall) idle = wall;

  const caller = options.callerTimeoutMs;
  if (typeof caller === "number" && Number.isFinite(caller) && caller >= 1) {
    const capped = Math.max(1, Math.floor(caller));
    wall = Math.min(wall, capped);
    idle = Math.min(idle, capped);
  }

  return { isTestOrBuild, idleTimeoutMs: idle, wallTimeoutMs: wall };
}

export function formatTestHangDiagnostic(input: {
  killedAfterSec: number;
  hangReason: TestHangReason;
}): string {
  const n = Math.max(0, Math.round(input.killedAfterSec));
  return (
    `[TEST_HANG_DETECTED: killed after ${n}s (${input.hangReason} timeout) — ` +
    `likely async deadlock, unclosed handle/timer, or unresolved Promise. ` +
    `Inspect lock acquisition order, missing finally release, or stream ` +
    `backpressure/drain events before re-running.]`
  );
}

function appendCapped(
  current: string,
  chunk: Buffer,
  maxBytes: number,
): string {
  if (Buffer.byteLength(current, "utf8") >= maxBytes) return current;
  const next = current + chunk.toString("utf8");
  if (Buffer.byteLength(next, "utf8") <= maxBytes) return next;
  let trimmed = next;
  while (Buffer.byteLength(trimmed, "utf8") > maxBytes && trimmed.length > 0) {
    trimmed = trimmed.slice(0, Math.floor(trimmed.length * 0.95));
  }
  return trimmed;
}

function signalProcessTree(
  child: ChildProcessWithoutNullStreams,
  signalName: NodeJS.Signals,
  preferGroup: boolean,
): "process-group" | "direct-child-only" | "failed" {
  const pid = child.pid;
  if (pid === undefined) return "failed";
  if (preferGroup) {
    try {
      process.kill(-pid, signalName);
      return "process-group";
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return "process-group";
    }
  }
  try {
    child.kill(signalName);
    return preferGroup ? "direct-child-only" : "direct-child-only";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") {
      return preferGroup ? "process-group" : "direct-child-only";
    }
    return "failed";
  }
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function waitForLingerClear(
  leaderPid: number | undefined,
): Promise<number[]> {
  if (leaderPid === undefined) return [];
  const deadline = Date.now() + 500;
  let lingering: number[] = [];
  do {
    lingering = pidAlive(leaderPid) ? [leaderPid] : [];
    if (lingering.length === 0) return [];
    await sleep(25);
  } while (Date.now() < deadline);
  return lingering;
}

/**
 * Spawn a command under the smart test-hang watchdog.
 *
 * On POSIX uses `detached: true` so hang kills target the whole process group
 * (`process.kill(-pid, SIGTERM)` then SIGKILL after grace).
 */
export async function runWithTestHangWatchdog(
  options: RunWithTestHangWatchdogOptions,
): Promise<TestHangWatchdogResult> {
  const detectCommand =
    options.detectCommand ??
    [options.command, ...(options.args ?? [])].join(" ");
  const hangOpts: TestHangTimeoutOptions = {
    ...(options.idleTimeoutMs !== undefined
      ? { idleTimeoutMs: options.idleTimeoutMs }
      : {}),
    ...(options.wallTimeoutMs !== undefined
      ? { wallTimeoutMs: options.wallTimeoutMs }
      : {}),
    ...(options.callerTimeoutMs !== undefined
      ? { callerTimeoutMs: options.callerTimeoutMs }
      : {}),
  };
  const resolved = resolveTestHangTimeouts(detectCommand, hangOpts);

  const apply =
    options.forceWatchdog === true || resolved.isTestOrBuild;
  const idleTimeoutMs = apply
    ? resolved.idleTimeoutMs
    : Math.max(
        1,
        options.callerTimeoutMs ??
          options.wallTimeoutMs ??
          DEFAULT_TEST_WALL_TIMEOUT_MS,
      );
  const wallTimeoutMs = apply
    ? resolved.wallTimeoutMs
    : Math.max(
        1,
        options.callerTimeoutMs ??
          options.wallTimeoutMs ??
          DEFAULT_TEST_WALL_TIMEOUT_MS,
      );
  const killGraceMs = Math.max(
    50,
    Math.floor(options.killGraceMs ?? DEFAULT_TEST_KILL_GRACE_MS),
  );
  const maxOutputBytes = options.maxOutputBytes ?? MAX_OUTPUT_BYTES;
  const preferGroup = useProcessGroup();
  const startedAt = Date.now();

  if (options.signal?.aborted) {
    return {
      exitCode: null,
      signal: null,
      stdout: "",
      stderr: "",
      output: "",
      durationMs: 0,
      timedOut: false,
      idleTimedOut: false,
      aborted: true,
      testHangDetected: false,
      processCleanup: "not_needed",
      lingeringPids: [],
    };
  }

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(options.command, [...(options.args ?? [])], {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: preferGroup,
    }) as unknown as ChildProcessWithoutNullStreams;
  } catch (error) {
    return {
      exitCode: null,
      signal: null,
      stdout: "",
      stderr: "",
      output: "",
      durationMs: Math.max(0, Date.now() - startedAt),
      timedOut: false,
      idleTimedOut: false,
      aborted: false,
      testHangDetected: false,
      processCleanup: "failed",
      lingeringPids: [],
      spawnError: error instanceof Error ? error.message : String(error),
    };
  }

  let stdout = "";
  let stderr = "";
  let timedOut = false;
  let idleTimedOut = false;
  let aborted = false;
  let hangReason: TestHangReason | undefined;
  let processCleanup: TestHangWatchdogResult["processCleanup"] = "not_needed";
  let settled = false;
  let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
  let wallTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  let resolveResult!: (result: TestHangWatchdogResult) => void;
  const resultPromise = new Promise<TestHangWatchdogResult>((resolve) => {
    resolveResult = resolve;
  });

  const clearTimers = (): void => {
    if (wallTimer) clearTimeout(wallTimer);
    if (idleTimer) clearTimeout(idleTimer);
    if (forceKillTimer) clearTimeout(forceKillTimer);
    wallTimer = undefined;
    idleTimer = undefined;
    forceKillTimer = undefined;
  };

  const resetIdle = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      stop("idle");
    }, idleTimeoutMs);
  };

  const stop = (reason: "idle" | "wall" | "abort"): void => {
    if (settled) return;
    if (reason === "wall") {
      timedOut = true;
      hangReason = "wall";
    } else if (reason === "idle") {
      timedOut = true;
      idleTimedOut = true;
      hangReason = "idle";
    } else {
      aborted = true;
    }
    if (wallTimer) clearTimeout(wallTimer);
    if (idleTimer) clearTimeout(idleTimer);
    wallTimer = undefined;
    idleTimer = undefined;
    processCleanup = signalProcessTree(child, "SIGTERM", preferGroup);
    if (forceKillTimer) clearTimeout(forceKillTimer);
    forceKillTimer = setTimeout(() => {
      if (settled) return;
      const cleanup = signalProcessTree(child, "SIGKILL", preferGroup);
      if (processCleanup === "failed") processCleanup = cleanup;
    }, killGraceMs);
  };

  const finish = async (
    exitCode: number | null,
    exitSignal: NodeJS.Signals | null,
    spawnError?: string,
  ): Promise<void> => {
    if (settled) return;
    settled = true;
    clearTimers();
    try {
      child.stdout.destroy();
      child.stderr.destroy();
    } catch {
      // ignore
    }

    const leaderPid = child.pid;
    // Reap group on hang / abort so no zombies linger.
    if (timedOut || aborted) {
      const cleanup = signalProcessTree(child, "SIGKILL", preferGroup);
      if (processCleanup === "failed" || processCleanup === "not_needed") {
        processCleanup = cleanup;
      }
    }

    const lingeringPids = await waitForLingerClear(leaderPid);
    const durationMs = Math.max(0, Date.now() - startedAt);
    const testHangDetected = apply && timedOut && hangReason !== undefined;
    const hangDiagnostic = testHangDetected
      ? formatTestHangDiagnostic({
          killedAfterSec: durationMs / 1000,
          hangReason: hangReason!,
        })
      : undefined;

    const combined = [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`]
      .filter(Boolean)
      .join("\n\n");
    const output = hangDiagnostic
      ? combined
        ? `${combined}\n\n${hangDiagnostic}`
        : hangDiagnostic
      : combined;

    resolveResult({
      exitCode,
      signal: exitSignal,
      stdout,
      stderr,
      output,
      durationMs,
      timedOut,
      idleTimedOut,
      aborted,
      testHangDetected,
      ...(hangReason ? { hangReason } : {}),
      ...(hangDiagnostic ? { hangDiagnostic } : {}),
      ...(leaderPid !== undefined ? { pid: leaderPid } : {}),
      processCleanup:
        lingeringPids.length === 0 && processCleanup === "failed"
          ? "not_needed"
          : processCleanup,
      lingeringPids,
      ...(spawnError ? { spawnError } : {}),
    });
  };

  child.stdout.on("data", (chunk: Buffer) => {
    stdout = appendCapped(stdout, chunk, maxOutputBytes);
    resetIdle();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = appendCapped(stderr, chunk, maxOutputBytes);
    resetIdle();
  });

  child.on("error", (error) => {
    void finish(null, null, error.message);
  });

  child.on("exit", (code, exitSignal) => {
    void finish(code, exitSignal);
  });

  wallTimer = setTimeout(() => stop("wall"), wallTimeoutMs);
  resetIdle();

  const onAbort = (): void => stop("abort");
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    return await resultPromise;
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function parsePorcelainPaths(porcelain: string): string[] {
  const paths = new Set<string>();
  for (const line of porcelain.split("\n")) {
    if (!line.trim()) continue;
    // XY<space>path  or  XY<space>old -> new (rename)
    const body = line.slice(3);
    if (!body) continue;
    if (body.includes(" -> ")) {
      const parts = body.split(" -> ");
      const next = parts[parts.length - 1]?.trim();
      if (next) paths.add(next.replace(/\\/g, "/"));
      continue;
    }
    paths.add(body.trim().replace(/\\/g, "/"));
  }
  return [...paths].sort();
}

async function runGit(
  cwd: string,
  args: string[],
): Promise<{ ok: true; stdout: string } | { ok: false }> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout ?? "" };
  } catch {
    return { ok: false };
  }
}

/**
 * Lightweight git workspace snapshot. Never throws — returns `ok: false`
 * when not a git repo or git fails.
 */
export async function snapshotWorkspaceGit(
  cwd: string,
): Promise<WorkspaceGitSnapshot> {
  const status = await runGit(cwd, ["status", "--porcelain"]);
  if (!status.ok) {
    return { porcelain: "", diffStatHash: "", paths: [], ok: false };
  }
  const diff = await runGit(cwd, ["diff", "--stat", "HEAD"]);
  const diffStat = diff.ok ? diff.stdout : "";
  const porcelain = status.stdout.replace(/\r\n/g, "\n").trimEnd();
  const paths = parsePorcelainPaths(porcelain);
  const diffStatHash = createHash("sha256")
    .update(`${porcelain}\n${diffStat}`)
    .digest("hex")
    .slice(0, 16);
  return { porcelain, diffStatHash, paths, ok: true };
}

/** Synchronous-friendly variant for callers that prefer spawnSync. */
export function snapshotWorkspaceGitSync(cwd: string): WorkspaceGitSnapshot {
  try {
    const porcelainRaw = execFileSync("git", ["status", "--porcelain"], {
      cwd,
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
    });
    let diffStat = "";
    try {
      diffStat = execFileSync("git", ["diff", "--stat", "HEAD"], {
        cwd,
        encoding: "utf8",
        timeout: 5_000,
        windowsHide: true,
      });
    } catch {
      diffStat = "";
    }
    const porcelain = String(porcelainRaw).replace(/\r\n/g, "\n").trimEnd();
    const paths = parsePorcelainPaths(porcelain);
    const diffStatHash = createHash("sha256")
      .update(`${porcelain}\n${diffStat}`)
      .digest("hex")
      .slice(0, 16);
    return { porcelain, diffStatHash, paths, ok: true };
  } catch {
    return { porcelain: "", diffStatHash: "", paths: [], ok: false };
  }
}

export function isSourceFilePath(path: string): boolean {
  const base = path.split(/[/\\]/u).pop() ?? path;
  return SOURCE_EXT_RE.test(base);
}

/**
 * Diff two workspace snapshots and report files mutated by a bash command.
 */
export function detectBashMutations(
  before: WorkspaceGitSnapshot,
  after: WorkspaceGitSnapshot,
): BashMutationReport {
  if (!before.ok || !after.ok) {
    return {
      bashEditDetected: false,
      mutatedFiles: [],
      sourceEditDetected: false,
      beforeOk: before.ok,
      afterOk: after.ok,
    };
  }

  const beforeMap = new Map<string, string>();
  for (const line of before.porcelain.split("\n")) {
    if (!line.trim()) continue;
    const path = parsePorcelainPaths(line)[0];
    if (path) beforeMap.set(path, line.slice(0, 2));
  }

  const mutated = new Set<string>();
  for (const line of after.porcelain.split("\n")) {
    if (!line.trim()) continue;
    const path = parsePorcelainPaths(line)[0];
    if (!path) continue;
    const xy = line.slice(0, 2);
    const prev = beforeMap.get(path);
    if (prev === undefined || prev !== xy) {
      mutated.add(path);
    }
  }

  // Paths that disappeared from porcelain (e.g. staged+committed mid-command)
  // are ignored; bash edits almost always leave dirty status.

  // Also catch hash-only changes (same paths, different content).
  if (mutated.size === 0 && before.diffStatHash !== after.diffStatHash) {
    for (const path of after.paths) {
      if (!before.paths.includes(path) || before.porcelain !== after.porcelain) {
        mutated.add(path);
      }
    }
    // Fallback: if hashes differ but porcelain path set identical, still mark
    // all currently dirty paths as mutated (content changed in place).
    if (mutated.size === 0) {
      for (const path of after.paths) mutated.add(path);
    }
  }

  const mutatedFiles = [...mutated].sort();
  const sourceEditDetected = mutatedFiles.some((p) => isSourceFilePath(p));
  return {
    bashEditDetected: mutatedFiles.length > 0,
    mutatedFiles,
    sourceEditDetected,
    beforeOk: true,
    afterOk: true,
  };
}

/**
 * True when the command looks like an inline script / shell rewrite used to
 * bypass `edit_file` / `write_file` (python -c, node -e, sed -i, heredoc, …).
 */
export function looksLikeInlineScriptEdit(command: string): boolean {
  const cmd = command;
  if (/\bpython(?:3)?\b/i.test(cmd) && /\s-c\b/.test(cmd)) return true;
  if (/\bnode(?:js)?\b/i.test(cmd) && /\s(?:-e|--eval)\b/.test(cmd)) return true;
  if (/\bsed\b/i.test(cmd) && /\s-i\b/.test(cmd)) return true;
  if (/\bperl\b/i.test(cmd) && /\s-i\b/.test(cmd)) return true;
  if (/\bperl\b/i.test(cmd) && /\s-e\b/.test(cmd)) return true;
  if (/cat\s*<</i.test(cmd)) return true;
  if (/<<['"]?\w+['"]?/.test(cmd)) return true;
  // Shell redirection writing a file: `> path` / `>> path` (not `2>` alone).
  if (/(?:^|[^0-9])>{1,2}\s*[^\s&|]+/.test(cmd)) return true;
  if (/\btee\b/i.test(cmd)) return true;
  return false;
}

export function formatBashEditNote(mutatedFiles: readonly string[]): string {
  const shown = mutatedFiles.slice(0, 6);
  const extra =
    mutatedFiles.length > shown.length
      ? ` +${mutatedFiles.length - shown.length} more`
      : "";
  const list = shown.join(", ") + extra;
  return (
    `[NOTE: Source files mutated via bash (${list}). Prefer edit_file/write_file ` +
    `for surgical edits so diagnostics and checkpoints track your changes cleanly.]`
  );
}

/**
 * Normalize timestamps, durations, temp paths, and line/column noise so
 * identical test failures hash the same across runs.
 */
export function normalizeTestFailureOutput(output: string): string {
  return output
    .replace(ANSI_RE, "")
    .replace(TIMESTAMP_RE, "<ts>")
    .replace(DURATION_RE, "<dur>")
    .replace(HEX_ID_RE, "<id>")
    .replace(TEMP_PATH_RE, (match) => {
      const parts = match.split(/[/\\]/u).filter(Boolean);
      return parts.length > 0 ? `<tmp>/${parts[parts.length - 1]}` : "<tmp>";
    })
    .replace(ABS_PATH_RE, (match) => {
      const parts = match.split("/").filter(Boolean);
      return parts.length > 0 ? `<path>/${parts[parts.length - 1]}` : "<path>";
    })
    .replace(LINE_COL_RE, ":<loc>")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .toLowerCase();
}

/**
 * Pure helper: stable failure signature hash for test/bash output.
 */
export function fingerprintTestFailureOutput(output: string): string {
  const normalized = normalizeTestFailureOutput(output);
  return createHash("sha256").update(normalized).digest("hex").slice(0, 24);
}

export function formatRepeatedFailureWarning(count: number): string {
  const n = Math.max(1, Math.floor(count));
  return (
    `[REPEATED_FAILURE_SIGNATURE: Identical test failure repeated ${n}x in a row — ` +
    `stop minor tweaks and rethink the root cause.]`
  );
}

export interface RepeatedFailureObservation {
  /** True when this observation is a failure worth fingerprinting. */
  failed: boolean;
  output: string;
}

export interface RepeatedFailureUpdate {
  fingerprint: string | null;
  consecutiveCount: number;
  /** True when ≥ threshold consecutive identical failure signatures. */
  repeated: boolean;
  warning?: string;
}

/**
 * Tracks consecutive identical bash/test failure signatures across calls.
 */
export class BashFailureSignatureTracker {
  private lastFingerprint: string | null = null;
  private consecutiveCount = 0;

  constructor(private readonly threshold = 3) {}

  reset(): void {
    this.lastFingerprint = null;
    this.consecutiveCount = 0;
  }

  observe(observation: RepeatedFailureObservation): RepeatedFailureUpdate {
    if (!observation.failed) {
      this.reset();
      return {
        fingerprint: null,
        consecutiveCount: 0,
        repeated: false,
      };
    }

    const fingerprint = fingerprintTestFailureOutput(observation.output);
    if (fingerprint === this.lastFingerprint) {
      this.consecutiveCount += 1;
    } else {
      this.lastFingerprint = fingerprint;
      this.consecutiveCount = 1;
    }

    const repeated = this.consecutiveCount >= this.threshold;
    return {
      fingerprint,
      consecutiveCount: this.consecutiveCount,
      repeated,
      ...(repeated
        ? { warning: formatRepeatedFailureWarning(this.consecutiveCount) }
        : {}),
    };
  }
}

/** Per-workspace trackers for the golden bash primitive. */
const workspaceFailureTrackers = new Map<string, BashFailureSignatureTracker>();

export function getBashFailureSignatureTracker(
  workspaceRoot: string,
): BashFailureSignatureTracker {
  let tracker = workspaceFailureTrackers.get(workspaceRoot);
  if (!tracker) {
    tracker = new BashFailureSignatureTracker();
    workspaceFailureTrackers.set(workspaceRoot, tracker);
  }
  return tracker;
}

/** Test helper: clear module-level trackers. */
export function resetBashFailureSignatureTrackers(): void {
  workspaceFailureTrackers.clear();
}

/**
 * Enrich bash tool output/metadata with hang diagnostic, mutation note, and
 * repeated-failure pivot warning. Pure-ish: only reads/writes the per-workspace
 * failure tracker.
 */
export function enrichBashToolOutcome(input: {
  workspaceRoot: string;
  command: string;
  output: string;
  ok: boolean;
  timedOut?: boolean;
  idleTimedOut?: boolean;
  durationMs?: number;
  mutation?: BashMutationReport;
}): {
  output: string;
  testHangDetected: boolean;
  hangReason?: TestHangReason;
  hangDiagnostic?: string;
  bashEditDetected: boolean;
  mutatedFiles: string[];
  bashEditNote?: string;
  failureFingerprint?: string;
  repeatedFailure?: boolean;
  repeatedFailureWarning?: string;
  testHangKills: number;
} {
  const notes: string[] = [];
  let testHangDetected = false;
  let hangReason: TestHangReason | undefined;
  let hangDiagnostic: string | undefined;
  let testHangKills = 0;

  const wasTest = isTestOrBuildCommand(input.command);
  const alreadyHasTestHang = /\[TEST_HANG_DETECTED:/u.test(input.output);
  if (wasTest && (input.timedOut || input.idleTimedOut)) {
    testHangDetected = true;
    hangReason = input.idleTimedOut ? "idle" : "wall";
    testHangKills = 1;
    hangDiagnostic = formatTestHangDiagnostic({
      killedAfterSec: (input.durationMs ?? 0) / 1000,
      hangReason,
    });
    // Append unless the watched runner (or a prior enrich) already injected it.
    if (!alreadyHasTestHang) {
      notes.push(hangDiagnostic);
    }
  }

  const mutation = input.mutation;
  const bashEditDetected = Boolean(mutation?.bashEditDetected);
  const mutatedFiles = mutation?.mutatedFiles ?? [];
  let bashEditNote: string | undefined;
  if (
    mutation?.sourceEditDetected &&
    looksLikeInlineScriptEdit(input.command)
  ) {
    bashEditNote = formatBashEditNote(mutatedFiles);
    notes.push(bashEditNote);
  }

  const tracker = getBashFailureSignatureTracker(input.workspaceRoot);
  const failureUpdate = tracker.observe({
    failed: !input.ok,
    output: input.output,
  });

  if (failureUpdate.repeated && failureUpdate.warning) {
    notes.push(failureUpdate.warning);
  }

  const output =
    notes.length > 0
      ? input.output
        ? `${input.output}\n\n${notes.join("\n")}`
        : notes.join("\n")
      : input.output;

  return {
    output,
    testHangDetected,
    ...(hangReason ? { hangReason } : {}),
    ...(hangDiagnostic ? { hangDiagnostic } : {}),
    bashEditDetected,
    mutatedFiles,
    ...(bashEditNote ? { bashEditNote } : {}),
    ...(failureUpdate.fingerprint
      ? { failureFingerprint: failureUpdate.fingerprint }
      : {}),
    ...(failureUpdate.repeated ? { repeatedFailure: true } : {}),
    ...(failureUpdate.warning
      ? { repeatedFailureWarning: failureUpdate.warning }
      : {}),
    testHangKills,
  };
}
