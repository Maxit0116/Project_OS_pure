import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyEvent, eventKey, fold, rehydrate } from "./src/index.ts";
import type { OrderEvent, OrderState, Snapshot } from "./src/types.ts";

describe("event-sourced order machine", () => {
  it("folds created→placed→paid in causal order", () => {
    const events: OrderEvent[] = [
      { type: "created", id: "o1", at: 1 },
      { type: "placed", id: "o1", at: 2 },
      { type: "paid", id: "o1", at: 3, amount: 50 },
    ];
    const state = fold(events);
    assert.ok(state);
    assert.equal(state.status, "paid");
    assert.equal(state.amount, 50);
    assert.equal(state.version, 3);
  });

  it("handles out-of-order arrival by sorting on at", () => {
    const events: OrderEvent[] = [
      { type: "paid", id: "o1", at: 3, amount: 10 },
      { type: "created", id: "o1", at: 1 },
      { type: "placed", id: "o1", at: 2 },
    ];
    const state = fold(events);
    assert.ok(state);
    assert.equal(state.status, "paid");
    assert.equal(state.amount, 10);
  });

  it("idempotent replay does not bump version", () => {
    let state: OrderState | null = null;
    const e: OrderEvent = { type: "created", id: "o1", at: 1 };
    state = applyEvent(state, e);
    const v1 = state!.version;
    state = applyEvent(state, e);
    assert.equal(state!.version, v1);
    assert.equal(state!.seenEventKeys.has(eventKey(e)), true);
  });

  it("rejects illegal paid-from-draft transition", () => {
    let state: OrderState | null = applyEvent(null, {
      type: "created",
      id: "o1",
      at: 1,
    });
    const before = state!.status;
    state = applyEvent(state, { type: "paid", id: "o1", at: 2, amount: 1 });
    assert.equal(state!.status, before);
    assert.equal(state!.amount, null);
  });

  it("snapshot recovery skips events at/before watermark", () => {
    const baseEvents: OrderEvent[] = [
      { type: "created", id: "o1", at: 1 },
      { type: "placed", id: "o1", at: 2 },
    ];
    const folded = fold(baseEvents)!;
    const snap: Snapshot = {
      state: {
        ...folded,
        seenEventKeys: new Set(folded.seenEventKeys),
      },
      watermarkAt: 2,
    };
    const more: OrderEvent[] = [
      { type: "created", id: "o1", at: 1 },
      { type: "placed", id: "o1", at: 2 },
      { type: "paid", id: "o1", at: 3, amount: 9 },
    ];
    const state = rehydrate(snap, more)!;
    assert.equal(state.status, "paid");
    assert.equal(state.amount, 9);
    assert.equal(state.version, folded.version + 1);
  });
});
