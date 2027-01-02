import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDispatcher } from "./src/index.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("job dispatcher SPEC", () => {
  it("runs higher priority before lower when both are queued", async () => {
    const order: number[] = [];
    const d = createDispatcher({ concurrency: 1, rate: 100, perMs: 1, ttlMs: 50 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const blocker = d.submit(async () => { await gate; });
    await sleep(5);
    const low = d.submit(async () => { order.push(1); return 1; }, { priority: 1 });
    const high = d.submit(async () => { order.push(10); return 10; }, { priority: 10 });
    release();
    await Promise.all([blocker, low, high]);
    assert.deepEqual(order, [10, 1]);
    await d.drain();
  });

  it("rate-limits starts", async () => {
    const started: number[] = [];
    const d = createDispatcher({ concurrency: 4, rate: 2, perMs: 80, ttlMs: 50 });
    const jobs = [0, 1, 2, 3].map((i) =>
      d.submit(async () => { started.push(Date.now()); await sleep(10); return i; }),
    );
    await Promise.all(jobs);
    assert.equal(started.length, 4);
    const span = started[2]! - started[0]!;
    assert.ok(span >= 60, `expected rate gap, got ${span}ms`);
    await d.drain();
  });

  it("cancels via AbortSignal", async () => {
    const d = createDispatcher({ concurrency: 1, rate: 10, perMs: 1, ttlMs: 50 });
    const ac = new AbortController();
    const p = d.submit(async () => {
      await sleep(300);
      return 1;
    }, { signal: ac.signal });
    await sleep(20);
    ac.abort();
    await assert.rejects(p, /abort/i);
    await d.drain();
  });

  it("coalesces idempotency keys and skips caching errors", async () => {
    let runs = 0;
    const d = createDispatcher({ concurrency: 2, rate: 50, perMs: 1, ttlMs: 200 });
    const a = d.submit(async () => { runs += 1; await sleep(40); return "ok"; }, { key: "k1" });
    const b = d.submit(async () => { runs += 1; return "other"; }, { key: "k1" });
    assert.equal(await a, "ok");
    assert.equal(await b, "ok");
    assert.equal(runs, 1);
    let fails = 0;
    await assert.rejects(d.submit(async () => { fails += 1; throw new Error("boom"); }, { key: "err" }), /boom/);
    await assert.rejects(d.submit(async () => { fails += 1; throw new Error("boom"); }, { key: "err" }), /boom/);
    assert.equal(fails, 2);
    await d.drain();
  });

  it("drain rejects new submits and waits for in-flight", async () => {
    const d = createDispatcher({ concurrency: 1, rate: 10, perMs: 1, ttlMs: 50 });
    let finished = false;
    const inflight = d.submit(async () => { await sleep(80); finished = true; });
    await sleep(5);
    const drained = d.drain();
    await assert.rejects(d.submit(async () => 1), /drain/i);
    await drained;
    assert.equal(finished, true);
    await inflight;
  });
});
