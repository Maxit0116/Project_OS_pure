import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OrderMachine } from "./src/index.ts";

describe("tx state machine", () => {
  it("applies a legal transition and keeps index in sync", () => {
    const m = new OrderMachine();
    m.create("o1", 10);
    const next = m.transition("o1", "placed");
    assert.equal(next.status, "placed");
    assert.deepEqual(
      m.byStatus("placed").map((o) => o.id),
      ["o1"],
    );
    assert.deepEqual(m.byStatus("draft"), []);
  });

  it("rolls back storage+index when crashAfterStorage is set", () => {
    const m = new OrderMachine();
    m.create("o2", 20);
    const rolled = m.transition("o2", "placed", { crashAfterStorage: true });
    assert.equal(rolled.status, "draft");
    assert.equal(m.storage.get("o2")?.status, "draft");
    assert.deepEqual(
      m.byStatus("draft").map((o) => o.id),
      ["o2"],
    );
    assert.deepEqual(m.byStatus("placed"), []);
  });

  it("rejects illegal transitions without mutating", () => {
    const m = new OrderMachine();
    m.create("o3", 5);
    assert.throws(() => m.transition("o3", "paid"));
    assert.equal(m.storage.get("o3")?.status, "draft");
  });
});
