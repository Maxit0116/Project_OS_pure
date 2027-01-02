import type { OrderEvent, OrderState } from "./types.ts";
import { applyEvent } from "./reduce.ts";

export type Snapshot = {
  state: OrderState;
  /** Events after this watermark were not included in the snapshot. */
  watermarkAt: number;
};

/**
 * BUG: replays events in array order (not by `at`), and snapshot recovery
 * re-applies events at/before watermark (double-apply).
 */
export function rehydrate(
  snapshot: Snapshot | null,
  events: readonly OrderEvent[],
): OrderState | null {
  let state: OrderState | null = snapshot ? { ...snapshot.state, seenEventKeys: new Set(snapshot.state.seenEventKeys) } : null;
  for (const event of events) {
    // BUG: should skip event.at <= watermark when snapshot present
    state = applyEvent(state, event);
  }
  return state;
}

export function fold(events: readonly OrderEvent[]): OrderState | null {
  return rehydrate(null, events);
}
