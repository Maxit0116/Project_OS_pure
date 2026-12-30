import type { OrderEvent, OrderState } from "./types.ts";

export function eventKey(e: OrderEvent): string {
  return `${e.type}:${e.id}:${e.at}`;
}

/** BUG: ignores out-of-order timestamps; no idempotency; illegal transitions allowed. */
export function applyEvent(state: OrderState | null, event: OrderEvent): OrderState {
  if (state === null) {
    if (event.type !== "created") {
      // BUG: creates phantom state from non-created events
      return {
        id: event.id,
        status: "draft",
        amount: null,
        version: 1,
        seenEventKeys: new Set([eventKey(event)]),
      };
    }
    return {
      id: event.id,
      status: "draft",
      amount: null,
      version: 1,
      seenEventKeys: new Set([eventKey(event)]),
    };
  }

  // BUG: no idempotent replay — duplicate events bump version
  const next: OrderState = {
    ...state,
    seenEventKeys: new Set(state.seenEventKeys),
    version: state.version + 1,
  };
  next.seenEventKeys.add(eventKey(event));

  switch (event.type) {
    case "created":
      return next;
    case "placed":
      next.status = "placed";
      return next;
    case "paid":
      // BUG: allows paid from draft
      next.status = "paid";
      next.amount = event.amount;
      return next;
    case "cancelled":
      next.status = "cancelled";
      return next;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}
