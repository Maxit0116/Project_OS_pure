import type { Clock } from "../core/clock.ts";
import type { Priority } from "../core/types.ts";

export type AgingConfig = {
  /** Milliseconds of wait that grant +1 effective priority. */
  boostEveryMs: number;
  /** Max boost that may be added on top of base priority. */
  maxBoost: number;
};

export const DEFAULT_AGING: AgingConfig = {
  boostEveryMs: 100,
  maxBoost: 8,
};

/** Compute effective priority = base + aging boost (capped). */
export function effectivePriority(
  base: Priority,
  enqueuedAt: number,
  clock: Clock,
  config: AgingConfig = DEFAULT_AGING,
): number {
  const waited = Math.max(0, clock.now() - enqueuedAt);
  const boost = Math.min(
    config.maxBoost,
    Math.floor(waited / config.boostEveryMs),
  );
  return base + boost;
}
