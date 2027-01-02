import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBackoffMs,
  createMemoryStore,
  createRetryQueue,
  type BackoffClock,
} from "./src/index.ts";

function fakeClock(seed = 0): BackoffClock & { sleeps: number[] } {
  let t = 1_000_000;
  let r = seed;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    random: () => {
      r = (r * 1_103_515_245 + 12_345) % 0x1_0000_0000;
      return (r >>> 0) / 0x1_0000_0000;
    },
  };
}

describe("tier3 idempotent retry queue", () => {
  it("dedupes concurrent enqueue by idempotency key", async () => {
    const store = createMemoryStore<{ n: number }>();
    const clock = fakeClock(7);
    const q = createRetryQueue(store, {
      maxAttempts: 3,
      baseDelayMs: 10,
      jitterRatio: 0.1,
      clock,
    });

    const [a, b] = await Promise.all([
      q.enqueue({ idempotencyKey: "k1", payload: { n: 1 } }),
      q.enqueue({ idempotencyKey: "k1", payload: { n: 2 } }),
    ]);
    assert.equal(a.id, b.id);
    assert.equal(store.allJobs().length, 1);
  });

  it("uses injectable clock for deterministic backoff", () => {
    const clock = fakeClock(42);
    const sequence = [1, 2, 3, 4].map((attempt) =>
      computeBackoffMs(attempt, 10, 0.5, clock),
    );
    const clock2 = fakeClock(42);
    const again = [1, 2, 3, 4].map((attempt) =>
      computeBackoffMs(attempt, 10, 0.5, clock2),
    );
    assert.deepEqual(sequence, again);
    assert.ok(sequence.every((n) => Number.isFinite(n) && n >= 10));
    // Must consume clock.random — a wall Math.random implementation will not
    // reproduce this exact seeded sequence.
    assert.deepEqual(sequence, [13, 27, 44, 119]);
  });

  it("moves exhausted jobs to persisted DLQ", async () => {
    const store = createMemoryStore<string>();
    const clock = fakeClock(1);
    const q = createRetryQueue(store, {
      maxAttempts: 2,
      baseDelayMs: 1,
      jitterRatio: 0,
      clock,
    });
    await q.enqueue({ idempotencyKey: "x", payload: "boom" });
    await q.run(async () => {
      throw new Error("always");
    });
    assert.equal(q.listDead().length, 1);
    const snap = q.snapshot();
    const store2 = createMemoryStore<string>();
    const q2 = createRetryQueue(store2, {
      maxAttempts: 2,
      baseDelayMs: 1,
      jitterRatio: 0,
      clock,
    });
    q2.restore(snap);
    assert.equal(q2.listDead().length, 1);
    assert.equal(q2.listDead()[0]?.reason, "always");
  });

  it("invokes clock.sleep during retries", async () => {
    const store = createMemoryStore<number>();
    const clock = fakeClock(9);
    const q = createRetryQueue(store, {
      maxAttempts: 2,
      baseDelayMs: 4,
      jitterRatio: 0,
      clock,
    });
    await q.enqueue({ idempotencyKey: "s", payload: 1 });
    let n = 0;
    await q.run(async () => {
      n += 1;
      if (n === 1) throw new Error("once");
    });
    assert.ok(clock.sleeps.length >= 1);
    assert.equal(clock.sleeps[0], 4);
  });
});
