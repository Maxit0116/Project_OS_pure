import type { BackoffClock } from "./types.ts";

export function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  jitterRatio: number,
  clock: BackoffClock,
): number {
  const exp = baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const jitter = exp * jitterRatio * clock.random();
  return Math.floor(exp + jitter);
}

export async function waitBackoff(
  attempt: number,
  baseDelayMs: number,
  jitterRatio: number,
  clock: BackoffClock,
): Promise<number> {
  const ms = computeBackoffMs(attempt, baseDelayMs, jitterRatio, clock);
  await clock.sleep(ms);
  return ms;
}
