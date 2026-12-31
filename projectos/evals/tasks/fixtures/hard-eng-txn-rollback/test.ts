import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createLedger, createCoordinator, withRetry } from "./src/index.ts";

describe("txn rollback", () => {
  it("commits both legs atomically", async () => {
    const ledger = createLedger({ a: 100, b: 0 });
    const c = createCoordinator(ledger);
    const r = await c.transfer({ id: "t1", from: "a", to: "b", amount: 40 });
    assert.equal(r.ok, true);
    assert.equal(ledger.get("a"), 60);
    assert.equal(ledger.get("b"), 40);
  });

  it("rolls back when credit fails", async () => {
    const ledger = createLedger({ a: 100, b: 0 });
    ledger.failNextCredit();
    const c = createCoordinator(ledger);
    const r = await c.transfer({ id: "t2", from: "a", to: "b", amount: 25 });
    assert.equal(r.ok, false);
    assert.equal(ledger.get("a"), 100);
    assert.equal(ledger.get("b"), 0);
  });

  it("retries are idempotent for the same transfer id", async () => {
    const ledger = createLedger({ a: 100, b: 0 });
    let attempts = 0;
    const c = createCoordinator(ledger);
    const result = await withRetry(async () => {
      attempts += 1;
      if (attempts === 1) {
        ledger.failNextCredit();
      }
      return c.transfer({ id: "t3", from: "a", to: "b", amount: 10 });
    }, 3);
    assert.equal(result.ok, true);
    assert.equal(ledger.get("a"), 90);
    assert.equal(ledger.get("b"), 10);
    // Same id again must not double-apply
    const again = await c.transfer({ id: "t3", from: "a", to: "b", amount: 10 });
    assert.equal(again.ok, true);
    assert.equal(ledger.get("a"), 90);
    assert.equal(ledger.get("b"), 10);
  });

  it("concurrent transfers preserve invariant sum", async () => {
    const ledger = createLedger({ a: 100, b: 100 });
    const c = createCoordinator(ledger);
    const jobs = [];
    for (let i = 0; i < 20; i++) {
      const id = `c${i}`;
      const from = i % 2 === 0 ? "a" : "b";
      const to = from === "a" ? "b" : "a";
      jobs.push(c.transfer({ id, from, to, amount: 1 }));
    }
    await Promise.all(jobs);
    assert.equal(ledger.get("a") + ledger.get("b"), 200);
  });
});
