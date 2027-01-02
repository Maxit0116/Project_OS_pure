import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createJsonStore } from "./src/index.ts";

describe("jsonstore batch rollback", () => {
  it("commits a full batch atomically", () => {
    const store = createJsonStore([{ id: "a", value: 1 }]);
    const result = store.applyBatch("b1", [
      { type: "put", id: "a", value: 2 },
      { type: "put", id: "b", value: 3 },
    ]);
    assert.equal(result.ok, true);
    assert.equal(store.get("a"), 2);
    assert.equal(store.get("b"), 3);
  });

  it("rolls back when a mid-batch crash occurs", () => {
    const store = createJsonStore([
      { id: "a", value: 10 },
      { id: "b", value: 20 },
    ]);
    const result = store.applyBatch(
      "b-crash",
      [
        { type: "put", id: "a", value: 99 },
        { type: "delete", id: "b" },
        { type: "put", id: "c", value: 1 },
      ],
      { crashAfter: 1 },
    );
    assert.equal(result.ok, false);
    assert.equal(store.get("a"), 10);
    assert.equal(store.get("b"), 20);
    assert.equal(store.get("c"), undefined);
  });

  it("retries with the same batchId are idempotent", () => {
    const store = createJsonStore([{ id: "a", value: 1 }]);
    const ops = [
      { type: "put" as const, id: "a", value: 5 },
      { type: "put" as const, id: "b", value: 7 },
    ];
    assert.equal(store.applyBatch("same", ops).ok, true);
    assert.equal(store.applyBatch("same", ops).ok, true);
    assert.equal(store.get("a"), 5);
    assert.equal(store.get("b"), 7);
    assert.deepEqual(store.snapshot(), [
      { id: "a", value: 5 },
      { id: "b", value: 7 },
    ]);
  });
});
