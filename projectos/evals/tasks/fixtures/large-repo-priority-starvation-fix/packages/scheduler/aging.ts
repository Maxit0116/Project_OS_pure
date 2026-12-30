import type { Clock } from "../core/clock.ts";
import type { Priority } from "../core/types.ts";

export type AgingConfig = {
  boostEveryMs: number;
  maxBoost: number;
};

export const DEFAULT_AGING: AgingConfig = {
  boostEveryMs: 100,
  maxBoost: 8,
};

/** BUG: ignores wait time — low priority jobs starve forever. */
export function effectivePriority(
  base: Priority,
  _enqueuedAt: number,
  _clock: Clock,
  _config: AgingConfig = DEFAULT_AGING,
): number {
  return base;
}
