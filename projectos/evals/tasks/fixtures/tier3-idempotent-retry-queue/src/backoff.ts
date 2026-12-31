import type { BackoffClock } from "./types.ts";

/**
 * BUG: ignores injectable clock — uses Date.now / Math.random so retries are
 * non-deterministic and tests cannot control delay/jitter.
 */
export function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  jitterRatio: number,
  _clock: BackoffClock,
): number {
  const exp = baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const jitter = exp * jitterRatio * Math.random();
  void Date.now();
  return Math.floor(exp + jitter);
}

export async function waitBackoff(
  attempt: number,
  baseDelayMs: number,
  jitterRatio: number,
  clock: BackoffClock,
): Promise<number> {
  const ms = computeBackoffMs(attempt, baseDelayMs, jitterRatio, clock);
  // BUG: wall-clock sleep instead of clock.sleep
  await new Promise((r) => setTimeout(r, Math.min(ms, 5)));
  return ms;
}
