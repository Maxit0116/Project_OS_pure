import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createStore,
  createCache,
  createService,
  fixedClock,
  normalizeTenantId,
  dayKeyFromDate,
} from "./src/index.ts";

describe("indirect root cause tenant lookup", () => {
  it("normalizes tenant ids case-insensitively", () => {
    assert.equal(normalizeTenantId("Acme"), "acme");
    assert.equal(normalizeTenantId("ACME"), "acme");
  });

  it("day keys are UTC calendar dates", () => {
    // 2024-01-01T02:00Z vs local offset must still be 2024-01-01
    const d = new Date("2024-01-01T02:30:00.000Z");
    assert.equal(dayKeyFromDate(d), "2024-01-01");
  });

  it("lookup returns correct tenant after mixed-case writes", () => {
    const store = createStore();
    const cache = createCache();
    const clock = fixedClock("2024-06-15T22:00:00.000Z");
    const svc = createService({ store, cache, clock });
    svc.write("TenantA", "alpha");
    const hit = svc.lookup("tenanta");
    assert.equal(hit?.value, "alpha");
    assert.equal(hit?.dayKey, "2024-06-15");
  });

  it("cache does not leak across tenants that differ only by case", () => {
    const store = createStore();
    const cache = createCache();
    const clock = fixedClock("2024-06-15T22:00:00.000Z");
    const svc = createService({ store, cache, clock });
    svc.write("Beta", "b1");
    svc.write("beta", "b2"); // same normalized tenant — overwrite
    assert.equal(svc.lookup("BETA")?.value, "b2");
  });

  it("day boundary uses UTC not local timezone string", () => {
    const store = createStore();
    const cache = createCache();
    // Near UTC midnight
    const clock = fixedClock("2024-01-01T00:30:00.000Z");
    const svc = createService({ store, cache, clock });
    svc.write("z", "near-midnight");
    const row = svc.lookup("z");
    assert.equal(row?.dayKey, "2024-01-01");
    // Warm cache then ensure dayKey identity matches store key
    assert.equal(svc.lookup("Z")?.value, "near-midnight");
  });
});
