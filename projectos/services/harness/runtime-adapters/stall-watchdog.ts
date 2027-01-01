/**
 * Milestone X8-B — Idle-stall watchdog + heartbeat for native CLI adapters.
 *
 * Tracks last stdout/stderr activity and fires a stall callback when the
 * child process goes silent longer than `idleStallTimeoutMs`. Optionally
 * emits heartbeats so consumers can distinguish "still working" from hung.
 */

import {
  DEFAULT_IDLE_STALL_TIMEOUT_MS,
  type RuntimeStreamEvent,
} from "./types.js";

export { DEFAULT_IDLE_STALL_TIMEOUT_MS };

export interface StallWatchdogOptions {
  /** Idle silence budget before stall. `0` / negative disables. */
  idleStallTimeoutMs?: number;
  /**
   * Heartbeat cadence while the child is alive. When omitted and idle stall
   * is enabled, defaults to `Math.min(15_000, idleStallTimeoutMs / 2)`.
   * `0` disables heartbeats.
   */
  heartbeatIntervalMs?: number;
  /** Called once when the idle budget is exhausted. */
  onStall?: (info: { idleMs: number; elapsedMs: number }) => void;
  /** Called on each heartbeat tick. */
  onHeartbeat?: (event: Extract<RuntimeStreamEvent, { type: "heartbeat" }>) => void;
  /** Injectable clock for offline tests. */
  now?: () => number;
  /** Injectable timer APIs for offline tests. */
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
}

export interface StallWatchdog {
  /** Record any stdout/stderr (or normalized stream) activity. */
  touch: () => void;
  /** Elapsed ms since watchdog start. */
  elapsedMs: () => number;
  /** Idle ms since last touch. */
  idleMs: () => number;
  /** Whether the stall callback has already fired. */
  didStall: () => boolean;
  /** Stop timers (idempotent). */
  stop: () => void;
}

/**
 * Resolve effective idle / heartbeat intervals from run + adapter defaults.
 */
export function resolveStallTimeouts(input: {
  idleStallTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  defaultIdleStallTimeoutMs?: number;
}): { idleStallTimeoutMs: number; heartbeatIntervalMs: number } {
  const idle =
    input.idleStallTimeoutMs !== undefined
      ? input.idleStallTimeoutMs
      : (input.defaultIdleStallTimeoutMs ?? DEFAULT_IDLE_STALL_TIMEOUT_MS);
  const idleStallTimeoutMs =
    Number.isFinite(idle) && idle > 0 ? Math.floor(idle) : 0;
  let heartbeat =
    input.heartbeatIntervalMs !== undefined
      ? input.heartbeatIntervalMs
      : idleStallTimeoutMs > 0
        ? Math.min(15_000, Math.max(1_000, Math.floor(idleStallTimeoutMs / 2)))
        : 0;
  if (!Number.isFinite(heartbeat) || heartbeat <= 0) heartbeat = 0;
  return {
    idleStallTimeoutMs,
    heartbeatIntervalMs: Math.floor(heartbeat),
  };
}

/**
 * Start an idle-stall + heartbeat watchdog. Call {@link StallWatchdog.touch}
 * on every byte of child I/O (or every normalized event). Always call
 * {@link StallWatchdog.stop} in a `finally`.
 */
export function createStallWatchdog(
  options: StallWatchdogOptions = {},
): StallWatchdog {
  const now = options.now ?? (() => Date.now());
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;
  const { idleStallTimeoutMs, heartbeatIntervalMs } = resolveStallTimeouts({
    ...(options.idleStallTimeoutMs !== undefined
      ? { idleStallTimeoutMs: options.idleStallTimeoutMs }
      : {}),
    ...(options.heartbeatIntervalMs !== undefined
      ? { heartbeatIntervalMs: options.heartbeatIntervalMs }
      : {}),
    // When callers omit idleStallTimeoutMs entirely on the watchdog itself,
    // treat as disabled unless they pass a positive value — adapters resolve
    // defaults before constructing.
    defaultIdleStallTimeoutMs: 0,
  });

  const startedAt = now();
  let lastTouchAt = startedAt;
  let stalled = false;
  let tickTimer: ReturnType<typeof setInterval> | undefined;

  const tickMs =
    idleStallTimeoutMs > 0 || heartbeatIntervalMs > 0
      ? Math.max(
          50,
          Math.min(
            heartbeatIntervalMs > 0 ? heartbeatIntervalMs : idleStallTimeoutMs,
            idleStallTimeoutMs > 0 ? idleStallTimeoutMs : heartbeatIntervalMs,
            1_000,
          ),
        )
      : 0;

  const stop = (): void => {
    if (tickTimer !== undefined) {
      clearIntervalFn(tickTimer);
      tickTimer = undefined;
    }
  };

  const fireStall = (): void => {
    if (stalled) return;
    stalled = true;
    stop();
    const idleMs = Math.max(0, now() - lastTouchAt);
    const elapsedMs = Math.max(0, now() - startedAt);
    options.onStall?.({ idleMs, elapsedMs });
  };

  if (tickMs > 0) {
    tickTimer = setIntervalFn(() => {
      if (stalled) return;
      const current = now();
      const idleMs = Math.max(0, current - lastTouchAt);
      const elapsedMs = Math.max(0, current - startedAt);
      if (idleStallTimeoutMs > 0 && idleMs >= idleStallTimeoutMs) {
        fireStall();
        return;
      }
      if (heartbeatIntervalMs > 0) {
        options.onHeartbeat?.({
          type: "heartbeat",
          elapsedMs,
          idleMs,
          message: `cli alive; idle ${idleMs}ms`,
        });
      }
    }, tickMs);
    // Do not keep the event loop alive solely for heartbeats in Node.
    if (
      tickTimer &&
      typeof tickTimer === "object" &&
      "unref" in tickTimer &&
      typeof tickTimer.unref === "function"
    ) {
      tickTimer.unref();
    }
  }

  return {
    touch: () => {
      if (stalled) return;
      lastTouchAt = now();
    },
    elapsedMs: () => Math.max(0, now() - startedAt),
    idleMs: () => Math.max(0, now() - lastTouchAt),
    didStall: () => stalled,
    stop,
  };
}
