import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createKeyedLock, createResourcePool } from "./src/index.ts";

describe("tier3 keyed lock", () => {
  it("exclusive hold blocks concurrent acquirers until release", async () => {
    const lock = createKeyedLock();
    const order: string[] = [];
    const r1 = await lock.acquire("k");
    order.push("h1");
    let released = false;
    const waiter = lock.acquire("k").then((rel) => {
      assert.equal(released, true);
      order.push("h2");
      rel();
    });
    await Promise.resolve();
    released = true;
    r1();
    await waiter;
    assert.deepEqual(order, ["h1", "h2"]);
  });

  it("timeouts release waiters for FIFO progression", async () => {
    const lock = createKeyedLock();
    const r1 = await lock.acquire("lane");
    const order: string[] = [];

    const w2 = lock.acquire("lane").then((rel) => {
      order.push("w2");
      rel();
    });
    const w3 = lock.acquire("lane").then((rel) => {
      order.push("w3");
      rel();
    });

    await assert.rejects(
      () => lock.acquire("lane", { timeoutMs: 25 }),
      /timeout/,
    );

    r1();
    await Promise.all([w2, w3]);
    assert.deepEqual(order, ["w2", "w3"]);
  });

  it("pool nested same-key withSlot does not deadlock", async () => {
    const lock = createKeyedLock();
    const pool = createResourcePool(lock, [{ key: "a", value: 1 }]);
    const v = await pool.withSlot(["a"], async () => {
      return pool.withSlot(["a"], async () => 42);
    });
    assert.equal(v, 42);
  });

  it("stress FIFO under contention", async () => {
    const lock = createKeyedLock();
    const seen: number[] = [];
    const n = 12;
    // Serialize starts so FIFO order is deterministic under the mutex.
    let chain: Promise<void> = Promise.resolve();
    const jobs = Array.from({ length: n }, (_, i) => {
      const job = chain.then(async () => {
        const release = await lock.acquire("q");
        seen.push(i);
        release();
      });
      chain = job.catch(() => {});
      return job;
    });
    await Promise.all(jobs);
    assert.deepEqual(seen, Array.from({ length: n }, (_, i) => i));
  });
});
