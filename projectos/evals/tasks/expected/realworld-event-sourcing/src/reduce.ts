import type { OrderEvent, OrderState } from "./types.ts";

export function eventKey(e: OrderEvent): string {
  return `${e.type}:${e.id}:${e.at}`;
}

export function applyEvent(state: OrderState | null, event: OrderEvent): OrderState {
  if (state === null) {
    if (event.type !== "created") {
      throw new Error("missing_created");
    }
    return {
      id: event.id,
      status: "draft",
      amount: null,
      version: 1,
      seenEventKeys: new Set([eventKey(event)]),
    };
  }

  const key = eventKey(event);
  if (state.seenEventKeys.has(key)) {
    return state;
  }

  const next: OrderState = {
    ...state,
    seenEventKeys: new Set(state.seenEventKeys),
  };
  next.seenEventKeys.add(key);

  switch (event.type) {
    case "created":
      return next;
    case "placed":
      if (state.status !== "draft") return state;
      next.status = "placed";
      next.version = state.version + 1;
      return next;
    case "paid":
      if (state.status !== "placed") return state;
      next.status = "paid";
      next.amount = event.amount;
      next.version = state.version + 1;
      return next;
    case "cancelled":
      if (state.status === "paid" || state.status === "cancelled") return state;
      next.status = "cancelled";
      next.version = state.version + 1;
      return next;
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}
