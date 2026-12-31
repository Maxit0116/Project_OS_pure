import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  reduce,
  compact,
  loadSnapshot,
  createProjection,
  replay,
  type Event,
  type Store,
} from "./src/index.ts";

function ev(seq: number, type: Event["type"], account: string, amount: number): Event {
  return { seq, type, account, amount };
}

describe("event compaction", () => {
  it("reduce applies in sequence order", () => {
    const events = [
      ev(2, "credit", "a", 5),
      ev(1, "set", "a", 10),
      ev(3, "debit", "a", 3),
    ];
    const bal = reduce({}, events);
    assert.equal(bal.a, 12);
  });

  it("compact writes snapshot and keeps ordered tail", () => {
    const store: Store = {
      events: [
        ev(1, "set", "a", 0),
        ev(2, "credit", "a", 10),
        ev(3, "credit", "b", 4),
        ev(4, "debit", "a", 2),
      ],
      snapshot: null,
    };
    compact(store, 3);
    assert.ok(store.snapshot);
    assert.equal(store.snapshot!.seq, 3);
    assert.equal(store.snapshot!.balances.a, 10);
    assert.equal(store.snapshot!.balances.b, 4);
    assert.deepEqual(store.events.map((e) => e.seq), [4]);
  });

  it("replay from snapshot + out-of-order tail is consistent", () => {
    const store: Store = {
      events: [
        ev(1, "set", "a", 0),
        ev(2, "credit", "a", 10),
        ev(3, "credit", "a", 5),
      ],
      snapshot: null,
    };
    compact(store, 2);
    store.events.push(ev(5, "debit", "a", 1));
    store.events.push(ev(4, "credit", "a", 2)); // out of order insert
    const state = replay(store);
    assert.equal(state.a, 16); // 10 + 5 + 2 - 1
  });

  it("projection matches replay after compact", () => {
    const store: Store = {
      events: [
        ev(1, "set", "x", 100),
        ev(2, "debit", "x", 40),
        ev(3, "credit", "x", 7),
      ],
      snapshot: null,
    };
    const proj = createProjection(store);
    compact(store, 2);
    proj.refresh();
    assert.equal(proj.get("x"), replay(store).x);
    assert.equal(proj.get("x"), 67);
  });
});
