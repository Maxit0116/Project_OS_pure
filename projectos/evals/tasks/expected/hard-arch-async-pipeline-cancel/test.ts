import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BoundedQueue, createPipeline } from "./src/index.ts";

describe("async pipeline cancel", () => {
  it("respects bounded queue capacity with backpressure", async () => {
    const q = new BoundedQueue<number>(2);
    assert.equal(await q.push(1), true);
    assert.equal(await q.push(2), true);
    let resolved = false;
    const pending = q.push(3).then((ok) => {
      resolved = true;
      return ok;
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(resolved, false);
    assert.equal(q.size, 2);
    assert.equal(await q.pop(), 1);
    assert.equal(await pending, true);
    assert.equal(q.size, 2);
  });

  it("abort stops producer and drains without hang", async () => {
    const pipeline = createPipeline(2);
    const ac = new AbortController();
    const seen: string[] = [];
    const started = pipeline.start(
      50,
      async (job) => {
        seen.push(job.id);
        await new Promise((r) => setTimeout(r, 5));
      },
      ac.signal,
    );
    await new Promise((r) => setTimeout(r, 15));
    ac.abort();
    await started;
    const stats = await pipeline.drain(500);
    assert.equal(stats.aborted, true);
    assert.ok(stats.produced < 50);
    assert.equal(stats.queueSize, 0);
    assert.ok(stats.consumed <= stats.produced);
    assert.ok(seen.length <= stats.produced);
  });

  it("drain waits for in-flight consumers", async () => {
    const pipeline = createPipeline(4);
    await pipeline.start(5, async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    const before = pipeline.stats();
    assert.ok(before.consumed < 5);
    const after = await pipeline.drain(1_000);
    assert.equal(after.consumed, 5);
    assert.equal(after.queueSize, 0);
  });
});
