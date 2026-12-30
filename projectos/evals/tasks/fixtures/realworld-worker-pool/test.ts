import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPool } from "./src/index.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("worker pool", () => {
  it("respects concurrency cap", async () => {
    const pool = createPool({ concurrency: 2 });
    let peak = 0;
    let active = 0;
    const tasks = Array.from({ length: 6 }, () =>
      pool.submit(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await sleep(30);
        active -= 1;
        return 1;
      }),
    );
    await Promise.all(tasks);
    assert.equal(peak, 2);
  });

  it("runs higher priority before lower (FIFO within same priority)", async () => {
    const pool = createPool({ concurrency: 1 });
    const order: string[] = [];
    let release!: () => void;
    const block = new Promise<void>((r) => {
      release = r;
    });
    // Occupy the single worker so subsequent submits stay queued and reorder by priority.
    void pool.submit(async () => {
      await block;
    });
    await sleep(10);

    const low = pool.submit(
      async () => {
        order.push("low");
      },
      { priority: 1 },
    );
    const high = pool.submit(
      async () => {
        order.push("high");
      },
      { priority: 10 },
    );
    const mid = pool.submit(
      async () => {
        order.push("mid");
      },
      { priority: 5 },
    );
    release();
    await Promise.all([low, high, mid]);
    await pool.drain();
    assert.deepEqual(order, ["high", "mid", "low"]);
  });

  it("rejects when aborted before start", async () => {
    const pool = createPool({ concurrency: 1 });
    let release!: () => void;
    const block = new Promise<void>((r) => {
      release = r;
    });
    void pool.submit(async () => {
      await block;
    });
    await sleep(10);

    const ac = new AbortController();
    const p = pool.submit(async () => "ran", { signal: ac.signal });
    ac.abort();
    await assert.rejects(p, (e: unknown) => {
      return e instanceof DOMException && e.name === "AbortError";
    });
    release();
    await pool.drain();
  });

  it("passes abort to running worker", async () => {
    const pool = createPool({ concurrency: 2 });
    const ac = new AbortController();
    let sawAbort = false;
    const p = pool.submit(async (signal) => {
      await sleep(20);
      sawAbort = signal.aborted;
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      return "ok";
    }, { signal: ac.signal });
    await sleep(5);
    ac.abort();
    await assert.rejects(p, (e: unknown) => {
      return e instanceof DOMException && e.name === "AbortError";
    });
    assert.equal(sawAbort, true);
    await pool.drain();
  });

  it("drain waits until queue empty and running settled", async () => {
    const pool = createPool({ concurrency: 2 });
    const done: string[] = [];
    void pool.submit(async () => {
      await sleep(40);
      done.push("a");
    });
    void pool.submit(async () => {
      await sleep(40);
      done.push("b");
    });
    const d = pool.drain();
    assert.equal(done.length, 0);
    await d;
    assert.deepEqual(done.sort(), ["a", "b"]);
  });
});
