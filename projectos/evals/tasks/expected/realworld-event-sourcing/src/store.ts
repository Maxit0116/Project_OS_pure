import type { OrderEvent, OrderState } from "./types.ts";
import { applyEvent } from "./reduce.ts";

export type Snapshot = {
  state: OrderState;
  watermarkAt: number;
};

export function rehydrate(
  snapshot: Snapshot | null,
  events: readonly OrderEvent[],
): OrderState | null {
  let state: OrderState | null = snapshot
    ? {
        ...snapshot.state,
        seenEventKeys: new Set(snapshot.state.seenEventKeys),
      }
    : null;
  const sorted = [...events].sort((a, b) => a.at - b.at || a.type.localeCompare(b.type));
  for (const event of sorted) {
    if (snapshot && event.at <= snapshot.watermarkAt) continue;
    state = applyEvent(state, event);
  }
  return state;
}

export function fold(events: readonly OrderEvent[]): OrderState | null {
  return rehydrate(null, events);
}
