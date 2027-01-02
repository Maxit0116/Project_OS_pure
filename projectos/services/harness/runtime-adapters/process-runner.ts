import {
  spawn,
  type ChildProcessWithoutNullStreams,
  type SpawnOptions,
} from "node:child_process";

import { createStallWatchdog } from "./stall-watchdog.js";
import type { RuntimeStreamEvent } from "./types.js";

export type SpawnImpl = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcessWithoutNullStreams;

export interface RunCliProcessInput {
  command: string;
  args: readonly string[];
  cwd: string;
  signal?: AbortSignal;
  timeoutMs: number;
  /**
   * Child process env. Callers SHOULD pass a scrubbed env from
   * `buildSanitizedCliEnv` — never the raw parent `process.env` wholesale.
   * When omitted, the runner still falls back to `process.env` for backward
   * compatibility with unit mocks; production adapters always supply a scrubbed env.
   */
  env?: NodeJS.ProcessEnv;
  spawnImpl?: SpawnImpl;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  /**
   * When true, attach a writable stdin pipe (ACP JSON-RPC). Default ignores
   * stdin so one-shot CLI adapters cannot hang waiting for input.
   */
  pipeStdin?: boolean;
  /**
   * Invoked once the child is spawned with a write helper. Used by ACP to
   * send newline-delimited JSON-RPC requests. Closing stdin after the
   * conversation ends is the caller's responsibility via `closeStdin`.
   */
  onSpawned?: (handles: {
    writeStdin: (chunk: string) => void;
    closeStdin: () => void;
    pid: number | undefined;
  }) => void;
  /** Grace period between SIGTERM and SIGKILL (default 1000ms). */
  killGraceMs?: number;
  /**
   * X8-B idle-stall watchdog: kill when no stdout/stderr arrives for this
   * many ms. `0` / omitted disables (wall-clock `timeoutMs` still applies).
   */
  idleStallTimeoutMs?: number;
  /** Optional heartbeat cadence while the child is alive. */
  heartbeatIntervalMs?: number;
  /** Forward watchdog heartbeats to the caller. */
  onHeartbeat?: (
    event: Extract<RuntimeStreamEvent, { type: "heartbeat" }>,
  ) => void;
}

export interface RunCliProcessResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  cancelled: boolean;
  /**
   * True when the idle-stall watchdog terminated the child (no I/O for
   * `idleStallTimeoutMs`). Distinct from wall-clock `timedOut`.
   */
  stalled: boolean;
  stdout: string;
  stderr: string;
  spawnError?: string;
  /** Idle ms observed when the stall watchdog fired (if any). */
  stallIdleMs?: number;
}

const DEFAULT_KILL_GRACE_MS = 1_000;
const STDOUT_CAP = 8 * 1024 * 1024;

/**
 * Spawn a CLI with an argv array (`shell: false`), stream stdout/stderr, and
 * enforce AbortSignal + wall-clock timeout (+ optional idle-stall watchdog)
 * with SIGTERM → SIGKILL cleanup against the POSIX process group (when
 * detached) so orphan children die too.
 */
export function runCliProcess(
  input: RunCliProcessInput,
): Promise<RunCliProcessResult> {
  const useProcessGroup = process.platform !== "win32";
  const spawnImpl = input.spawnImpl ?? (spawn as SpawnImpl);
  const killGraceMs = input.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  const stdinMode = input.pipeStdin ? "pipe" : "ignore";
  const idleStallTimeoutMs =
    typeof input.idleStallTimeoutMs === "number" &&
    Number.isFinite(input.idleStallTimeoutMs) &&
    input.idleStallTimeoutMs > 0
      ? Math.floor(input.idleStallTimeoutMs)
      : 0;
  const heartbeatIntervalMs =
    typeof input.heartbeatIntervalMs === "number" &&
    Number.isFinite(input.heartbeatIntervalMs) &&
    input.heartbeatIntervalMs > 0
      ? Math.floor(input.heartbeatIntervalMs)
      : 0;

  return new Promise((resolvePromise) => {
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let stalled = false;
    let stallIdleMs: number | undefined;
    let stdout = "";
    let stderr = "";
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
    let spawnError: string | undefined;

    const child = spawnImpl(input.command, [...input.args], {
      cwd: input.cwd,
      shell: false,
      stdio: [stdinMode, "pipe", "pipe"],
      windowsHide: true,
      env: input.env ?? process.env,
      detached: useProcessGroup,
    });

    // Swallow async stdin errors (e.g. write-after-end) so ACP permission
    // replies after closeStdin never become unhandled exceptions.
    if (input.pipeStdin) {
      child.stdin?.on("error", () => {
        // Ignore.
      });
    }

    const writeStdin = (chunk: string): void => {
      if (!input.pipeStdin) return;
      const stdin = child.stdin;
      if (!stdin || stdin.destroyed || stdin.writableEnded) return;
      try {
        stdin.write(chunk);
      } catch {
        // Ignore write-after-close; finish still settles on close/error.
      }
    };
    const closeStdin = (): void => {
      if (!input.pipeStdin) return;
      try {
        child.stdin?.end();
      } catch {
        // Ignore.
      }
    };

    input.onSpawned?.({
      writeStdin,
      closeStdin,
      pid: child.pid,
    });

    const stopChild = (signalName: NodeJS.Signals): void => {
      closeStdin();
      const pid = child.pid;
      if (pid === undefined) {
        try {
          child.kill(signalName);
        } catch {
          // Ignore; finish still settles on close/error.
        }
        return;
      }
      if (useProcessGroup) {
        try {
          process.kill(-pid, signalName);
          return;
        } catch (error) {
          // ESRCH: group already gone (or never existed in mocks) — fall through
          // to the direct child handle so abort/timeout still settles.
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "ESRCH") {
            // Fall through to direct kill for other failures too.
          }
        }
      }
      try {
        child.kill(signalName);
      } catch {
        // Ignore; finish still settles on close/error.
      }
    };

    const watchdog = createStallWatchdog({
      idleStallTimeoutMs,
      heartbeatIntervalMs,
      ...(input.onHeartbeat ? { onHeartbeat: input.onHeartbeat } : {}),
      onStall: ({ idleMs }) => {
        if (settled || stalled || timedOut || cancelled) return;
        stalled = true;
        stallIdleMs = idleMs;
        stopChild("SIGTERM");
        forceKillTimer = setTimeout(() => stopChild("SIGKILL"), killGraceMs);
      },
    });

    const append = (bucket: "stdout" | "stderr", chunk: Buffer | string): void => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      watchdog.touch();
      if (bucket === "stdout") {
        input.onStdout?.(text);
        if (stdout.length < STDOUT_CAP) {
          stdout = (stdout + text).slice(0, STDOUT_CAP);
        }
      } else {
        input.onStderr?.(text);
        if (stderr.length < STDOUT_CAP) {
          stderr = (stderr + text).slice(0, STDOUT_CAP);
        }
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => append("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer) => append("stderr", chunk));

    const timeout = setTimeout(() => {
      if (settled || stalled) return;
      timedOut = true;
      watchdog.stop();
      stopChild("SIGTERM");
      forceKillTimer = setTimeout(() => stopChild("SIGKILL"), killGraceMs);
    }, input.timeoutMs);

    const onAbort = (): void => {
      if (settled || cancelled || timedOut || stalled) return;
      cancelled = true;
      clearTimeout(timeout);
      watchdog.stop();
      stopChild("SIGTERM");
      forceKillTimer = setTimeout(() => stopChild("SIGKILL"), killGraceMs);
    };

    if (input.signal) {
      if (input.signal.aborted) onAbort();
      else input.signal.addEventListener("abort", onAbort, { once: true });
    }

    const finish = (
      exitCode: number | null,
      signal: NodeJS.Signals | null,
    ): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      watchdog.stop();
      if (forceKillTimer) clearTimeout(forceKillTimer);
      input.signal?.removeEventListener("abort", onAbort);
      child.stdout?.destroy();
      child.stderr?.destroy();
      try {
        child.stdin?.destroy();
      } catch {
        // Ignore.
      }
      resolvePromise({
        exitCode,
        signal,
        timedOut,
        cancelled,
        stalled,
        stdout,
        stderr,
        ...(stallIdleMs !== undefined ? { stallIdleMs } : {}),
        ...(spawnError ? { spawnError } : {}),
      });
    };

    child.once("error", (error) => {
      spawnError = error instanceof Error ? error.message : String(error);
      finish(null, null);
    });
    child.once("close", (code, signal) => finish(code, signal));
  });
}
