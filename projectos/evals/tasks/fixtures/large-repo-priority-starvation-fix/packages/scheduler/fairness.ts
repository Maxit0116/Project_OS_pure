import type { DispatchMetrics } from "./types.ts";

export function createDispatchMetrics(): DispatchMetrics {
  return { dispatched: 0, agedBoosts: 0, starvedPrevented: 0 };
}

export function noteDispatch(
  metrics: DispatchMetrics,
  opts: { aged: boolean; wasStarving: boolean },
): void {
  metrics.dispatched += 1;
  if (opts.aged) metrics.agedBoosts += 1;
  if (opts.wasStarving) metrics.starvedPrevented += 1;
}
