import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  Producer,
  consume,
  migrateAll,
  toV1,
  toV2,
} from "./src/index.ts";

describe("schema version compat", () => {
  it("round-trips pennies without float truncation", () => {
    const v2 = toV2({ version: 1, id: "m1", amount: 10.99, currency: "usd" });
    assert.equal(v2.amountMinor, 1099);
    assert.equal(v2.currency, "USD");
    const back = toV1(v2);
    assert.equal(back.amount, 10.99);
  });

  it("consumer dual-reads v1 and v2", () => {
    const fromV1 = consume({ version: 1, id: "a", amount: 1.5, currency: "eur" });
    assert.equal(fromV1.amountMinor, 150);
    assert.equal(fromV1.currency, "EUR");
    const fromV2 = consume({
      version: 2,
      id: "b",
      amountMinor: 200,
      currency: "gbp",
    });
    assert.equal(fromV2.amountMinor, 200);
    assert.equal(fromV2.currency, "GBP");
  });

  it("producer emits canonical v2", () => {
    const p = new Producer();
    const m = p.publish("x", 2.5, "usd");
    assert.equal(m.version, 2);
    assert.equal(m.amountMinor, 250);
    assert.equal(m.currency, "USD");
  });

  it("migrator normalizes mixed versions idempotently", () => {
    const rows = migrateAll([
      { version: 1, id: "1", amount: 0.1, currency: "usd" },
      { version: 2, id: "2", amountMinor: 99, currency: "usd" },
    ]);
    assert.equal(rows[0]?.amountMinor, 10);
    assert.equal(rows[1]?.amountMinor, 99);
    assert.equal(rows[0]?.currency, "USD");
    assert.equal(rows[1]?.currency, "USD");
    assert.deepEqual(migrateAll(rows), rows);
  });
});
