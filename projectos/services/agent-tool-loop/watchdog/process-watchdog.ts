/**
 * AG-08 Hung Subprocess Watchdog
 *
 * Safe child-process runner that distinguishes foreground commands from
 * background dev servers/watchers. Enforces hard wall-clock timeout AND
 * idle-output timeout (foreground), plus AbortSignal support. On POSIX,
 * spawns in a detached process group so timeout/abort performs clean
 * SIGTERM → grace → SIGKILL of the entire process tree (zero orphans).
 *
 * V16: settle on child `'exit'` (not pipe `'close'`). After a short output
 * drain, force-reap the process group and destroy/unref pipes so a
 * background `node server.mjs &` that inherited stdout/stderr cannot hold
 * the bash tool open past shell exit.
 */

import {
  execFileSync,
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { createHash } from "node:crypto";

import type {
  ProcessCleanupMode,
  ProcessRunMode,
  ProcessWatchdogHandle,
  ProcessWatchdogOptions,
  ProcessWatchdogResult,
  ProcessWatchdogStopReason,
} from "./types.js";

const DEFAULT_GRACE_PERIOD_MS = 1_000;
const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024;
const DEFAULT_FOREGROUND_WALL_MS = 60_000;
const DEFAULT_FOREGROUND_IDLE_MS = 30_000;
/** V16 default drain after shell exit before process-group SIGKILL. */
export const DEFAULT_EXIT_DRAIN_MS = 150;
const LINGER_POLL_MS = 25;
const LINGER_WAIT_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function useProcessGroup(): boolean {
  return process.platform !== "win32";
}

/**
 * Collect descendant PIDs via `/bin/ps` (POSIX). Returns [] on failure /
 * Windows. Used by tests and post-kill linger checks.
 */
export function listProcessGroupPids(leaderPid: number): number[] {
  if (!useProcessGroup() || !Number.isInteger(leaderPid) || leaderPid <= 0) {
    return [];
  }
  try {
    // `ps -o pid=,pgid=` is portable on Linux/macOS.
    const raw = execFileSync("/bin/ps", ["-o", "pid=,pgid=", "-ax"], {
      encoding: "utf8",
      timeout: 2_000,
      windowsHide: true,
    });
    const pids: number[] = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/u);
      if (parts.length < 2) continue;
      const pid = Number(parts[0]);
      const pgid = Number(parts[1]);
      if (pid > 0 && pgid === leaderPid) pids.push(pid);
    }
    return pids;
  } catch {
    return [];
  }
}

/** True when the PID (or process group leader) still exists. */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EPERM means it exists but we cannot signal it.
    return code === "EPERM";
  }
}

async function waitForLingerClear(
  leaderPid: number | undefined,
  trackedPids: readonly number[],
): Promise<number[]> {
  if (leaderPid === undefined && trackedPids.length === 0) return [];
  const deadline = Date.now() + LINGER_WAIT_MS;
  let lingering: number[] = [];
  do {
    const group =
      leaderPid !== undefined ? listProcessGroupPids(leaderPid) : [];
    const candidates = new Set<number>([...trackedPids, ...group]);
    if (leaderPid !== undefined) candidates.add(leaderPid);
    lingering = [...candidates].filter((pid) => pidAlive(pid));
    if (lingering.length === 0) return [];
    await new Promise((resolve) => setTimeout(resolve, LINGER_POLL_MS));
  } while (Date.now() < deadline);
  return lingering;
}

function appendCapped(
  current: string,
  chunk: Buffer,
  maxBytes: number,
): { text: string; truncated: boolean } {
  if (Buffer.byteLength(current, "utf8") >= maxBytes) {
    return { text: current, truncated: true };
  }
  const next = current + chunk.toString("utf8");
  if (Buffer.byteLength(next, "utf8") <= maxBytes) {
    return { text: next, truncated: false };
  }
  // Trim to maxBytes without splitting mid-codepoint carelessly: slice by string length approx.
  let trimmed = next;
  while (Buffer.byteLength(trimmed, "utf8") > maxBytes && trimmed.length > 0) {
    trimmed = trimmed.slice(0, Math.floor(trimmed.length * 0.95));
  }
  return { text: trimmed, truncated: true };
}

function signalProcessTree(
  child: ChildProcessWithoutNullStreams,
  signalName: NodeJS.Signals,
  preferGroup: boolean,
): ProcessCleanupMode {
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
    if (code === "ESRCH") return preferGroup ? "process-group" : "direct-child-only";
    return "failed";
  }
}

interface InternalRunState {
  child: ChildProcessWithoutNullStreams;
  mode: ProcessRunMode;
  preferGroup: boolean;
  gracePeriodMs: number;
  maxOutputBytes: number;
  startedAt: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  idleTimedOut: boolean;
  aborted: boolean;
  reason: ProcessWatchdogStopReason;
  processCleanup: ProcessCleanupMode;
  settled: boolean;
  forceKillTimer: ReturnType<typeof setTimeout> | undefined;
  wallTimer: ReturnType<typeof setTimeout> | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  trackedChildPids: number[];
  resolveResult: (result: ProcessWatchdogResult) => void;
  resultPromise: Promise<ProcessWatchdogResult>;
}

function clearTimers(state: InternalRunState): void {
  if (state.wallTimer) clearTimeout(state.wallTimer);
  if (state.idleTimer) clearTimeout(state.idleTimer);
  if (state.forceKillTimer) clearTimeout(state.forceKillTimer);
  state.wallTimer = undefined;
  state.idleTimer = undefined;
  state.forceKillTimer = undefined;
}

function resetIdleTimer(
  state: InternalRunState,
  idleTimeoutMs: number | undefined,
): void {
  if (state.idleTimer) clearTimeout(state.idleTimer);
  state.idleTimer = undefined;
  if (idleTimeoutMs === undefined || idleTimeoutMs <= 0) return;
  state.idleTimer = setTimeout(() => {
    stopRun(state, "idle");
  }, idleTimeoutMs);
}

function stopRun(
  state: InternalRunState,
  reason: Exclude<ProcessWatchdogStopReason, "exit" | "spawn_error">,
): void {
  if (state.settled) return;
  if (reason === "wall_clock") state.timedOut = true;
  if (reason === "idle") {
    state.idleTimedOut = true;
    state.timedOut = true;
  }
  if (reason === "abort") state.aborted = true;
  state.reason = reason;

  if (state.wallTimer) clearTimeout(state.wallTimer);
  if (state.idleTimer) clearTimeout(state.idleTimer);
  state.wallTimer = undefined;
  state.idleTimer = undefined;

  state.processCleanup = signalProcessTree(
    state.child,
    "SIGTERM",
    state.preferGroup,
  );
  if (state.forceKillTimer) clearTimeout(state.forceKillTimer);
  state.forceKillTimer = setTimeout(() => {
    if (state.settled) return;
    const cleanup = signalProcessTree(
      state.child,
      "SIGKILL",
      state.preferGroup,
    );
    if (state.processCleanup === "failed") state.processCleanup = cleanup;
  }, state.gracePeriodMs);
}

/**
 * V16: after the child exits, drain briefly, SIGKILL any process-group
 * orphans (background servers holding inherited pipes), destroy streams,
 * then settle. Never waits on pipe `'close'` / EOF from orphan FDs.
 */
async function settleAfterExit(
  state: InternalRunState,
  exitCode: number | null,
  exitSignal: NodeJS.Signals | null,
  exitDrainMs: number,
  spawnError?: string,
): Promise<void> {
  if (state.settled) return;

  if (exitDrainMs > 0) {
    await sleep(exitDrainMs);
  }
  if (state.settled) return;

  const leaderPid = state.child.pid;
  const groupBefore =
    leaderPid !== undefined ? listProcessGroupPids(leaderPid) : [];
  const orphansBefore = groupBefore.filter(
    (pid) => pid !== leaderPid && pidAlive(pid),
  );

  // Always reap the group so pipe-holding daemons cannot outlive the shell.
  const cleanup = signalProcessTree(
    state.child,
    "SIGKILL",
    state.preferGroup,
  );
  if (orphansBefore.length > 0) {
    state.processCleanup = cleanup;
  } else if (
    !state.timedOut &&
    !state.aborted &&
    !state.idleTimedOut &&
    !spawnError
  ) {
    // Clean exit with an empty group — no reaping was required.
    state.processCleanup = "not_needed";
  } else if (state.processCleanup === "failed") {
    state.processCleanup = cleanup;
  }

  await finishRun(state, exitCode, exitSignal, spawnError);
}

async function finishRun(
  state: InternalRunState,
  exitCode: number | null,
  exitSignal: NodeJS.Signals | null,
  spawnError?: string,
): Promise<void> {
  if (state.settled) return;
  state.settled = true;
  clearTimers(state);
  try {
    state.child.stdout.destroy();
    state.child.stderr.destroy();
  } catch {
    // ignore
  }

  const leaderPid = state.child.pid;
  const lingeringPids = await waitForLingerClear(
    leaderPid,
    state.trackedChildPids,
  );

  if (spawnError) {
    state.reason = "spawn_error";
  } else if (
    state.reason === "exit" ||
    (!state.timedOut && !state.aborted && !state.idleTimedOut)
  ) {
    state.reason = "exit";
  }

  let processCleanup: ProcessCleanupMode =
    lingeringPids.length === 0 && state.processCleanup === "failed"
      ? "not_needed"
      : state.processCleanup === "failed" && exitCode !== null
        ? "not_needed"
        : state.processCleanup;

  // Clean exit with no orphans after reap → not_needed. If we reaped
  // orphans after exit, keep process-group / direct-child-only.
  if (
    state.reason === "exit" &&
    !state.timedOut &&
    !state.aborted &&
    processCleanup !== "process-group" &&
    processCleanup !== "direct-child-only"
  ) {
    processCleanup = "not_needed";
  }

  const result: ProcessWatchdogResult = {
    exitCode,
    signal: exitSignal,
    stdout: state.stdout,
    stderr: state.stderr,
    durationMs: Math.max(0, Date.now() - state.startedAt),
    timedOut: state.timedOut,
    idleTimedOut: state.idleTimedOut,
    aborted: state.aborted,
    reason: state.reason,
    processCleanup,
    mode: state.mode,
    lingeringPids,
    ...(leaderPid !== undefined ? { pid: leaderPid } : {}),
    ...(spawnError ? { spawnError } : {}),
  };

  state.resolveResult(result);
}

function resolveTimeouts(options: ProcessWatchdogOptions): {
  mode: ProcessRunMode;
  wallClockTimeoutMs: number | undefined;
  idleTimeoutMs: number | undefined;
} {
  const mode: ProcessRunMode = options.mode ?? "foreground";
  if (mode === "foreground") {
    return {
      mode,
      wallClockTimeoutMs:
        options.wallClockTimeoutMs ?? DEFAULT_FOREGROUND_WALL_MS,
      idleTimeoutMs: options.idleTimeoutMs ?? DEFAULT_FOREGROUND_IDLE_MS,
    };
  }
  // Background: wall optional; idle off unless explicitly enforced.
  const idleTimeoutMs =
    options.enforceIdleOnBackground === true
      ? options.idleTimeoutMs
      : undefined;
  return {
    mode,
    wallClockTimeoutMs: options.wallClockTimeoutMs,
    idleTimeoutMs,
  };
}

/**
 * Spawn a child with watchdog protection. Returns a handle immediately;
 * await `handle.result` for the structured outcome.
 */
export function startWatchedProcess(
  options: ProcessWatchdogOptions,
): ProcessWatchdogHandle {
  if (!options.command || !options.command.trim()) {
    throw new Error("process-watchdog: command is required");
  }

  const { mode, wallClockTimeoutMs, idleTimeoutMs } = resolveTimeouts(options);
  if (mode === "foreground") {
    if (
      wallClockTimeoutMs === undefined ||
      wallClockTimeoutMs < 1 ||
      idleTimeoutMs === undefined ||
      idleTimeoutMs < 1
    ) {
      throw new Error(
        "process-watchdog: foreground mode requires positive wallClockTimeoutMs and idleTimeoutMs",
      );
    }
  }

  const preferGroup = useProcessGroup();
  const gracePeriodMs = options.gracePeriodMs ?? DEFAULT_GRACE_PERIOD_MS;
  const exitDrainMs =
    options.exitDrainMs !== undefined
      ? Math.max(0, Math.floor(options.exitDrainMs))
      : DEFAULT_EXIT_DRAIN_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const args = options.args ? [...options.args] : [];

  const child = spawn(options.command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    // Detached process group on POSIX so background children share -pid.
    detached: preferGroup,
  }) as ChildProcessWithoutNullStreams;

  let resolveResult!: (result: ProcessWatchdogResult) => void;
  const resultPromise = new Promise<ProcessWatchdogResult>((resolve) => {
    resolveResult = resolve;
  });

  const state: InternalRunState = {
    child,
    mode,
    preferGroup,
    gracePeriodMs,
    maxOutputBytes,
    startedAt: Date.now(),
    stdout: "",
    stderr: "",
    timedOut: false,
    idleTimedOut: false,
    aborted: false,
    reason: "exit",
    processCleanup: preferGroup ? "process-group" : "direct-child-only",
    settled: false,
    forceKillTimer: undefined,
    wallTimer: undefined,
    idleTimer: undefined,
    trackedChildPids: [],
    resultPromise,
    resolveResult,
  };

  // On POSIX detached spawn, the child is the process-group leader. Track any
  // nested PIDs we learn about from output heuristics is unnecessary — group
  // kill covers the tree. We still record the leader for linger checks.
  if (child.pid !== undefined) {
    state.trackedChildPids.push(child.pid);
  }

  const onStdout = (chunk: Buffer): void => {
    const { text } = appendCapped(state.stdout, chunk, maxOutputBytes);
    state.stdout = text;
    resetIdleTimer(state, idleTimeoutMs);
  };
  const onStderr = (chunk: Buffer): void => {
    const { text } = appendCapped(state.stderr, chunk, maxOutputBytes);
    state.stderr = text;
    resetIdleTimer(state, idleTimeoutMs);
  };

  child.stdout.on("data", onStdout);
  child.stderr.on("data", onStderr);

  if (options.stdin !== undefined) {
    child.stdin.end(options.stdin);
  } else {
    child.stdin.end();
  }

  if (wallClockTimeoutMs !== undefined && wallClockTimeoutMs > 0) {
    state.wallTimer = setTimeout(() => {
      stopRun(state, "wall_clock");
    }, wallClockTimeoutMs);
  }
  resetIdleTimer(state, idleTimeoutMs);

  const onAbort = (): void => {
    stopRun(state, "abort");
  };
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }

  child.once("error", (error) => {
    options.signal?.removeEventListener("abort", onAbort);
    void settleAfterExit(state, null, null, 0, error.message);
  });
  // V16: resolve on 'exit' — never wait for orphan pipe 'close'/EOF.
  child.once("exit", (code, signal) => {
    options.signal?.removeEventListener("abort", onAbort);
    void settleAfterExit(state, code, signal, exitDrainMs);
  });

  return {
    get pid() {
      return child.pid;
    },
    mode,
    result: resultPromise,
    stop(reason: "abort" | "wall_clock" | "idle" = "abort") {
      stopRun(state, reason);
    },
  };
}

/**
 * Convenience: start + await completion.
 */
export async function runWatchedProcess(
  options: ProcessWatchdogOptions,
): Promise<ProcessWatchdogResult> {
  const handle = startWatchedProcess(options);
  return handle.result;
}

/**
 * Stable fingerprint helper for shell argv sets (used by callers correlating
 * watchdog kills with stuck-loop fingerprints).
 */
export function fingerprintCommand(
  command: string,
  args: readonly string[] = [],
): string {
  return createHash("sha256")
    .update([command, ...args].join("\u0000"))
    .digest("hex")
    .slice(0, 24);
}
