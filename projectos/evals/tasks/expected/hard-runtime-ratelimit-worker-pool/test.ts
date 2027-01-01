import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPool } from "./src/index.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("rate-limited worker pool", () => {
  it("respects concurrency cap", async () => {
    const pool = createPool({ concurrency: 2, rateLimit: 100, windowMs: 1_000 });
    let peak = 0;
    let active = 0;
    const tasks = Array.from({ length: 6 }, () =>
      pool.submit(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await sleep(25);
        active -= 1;
        return 1;
      }),
    );
    await Promise.all(tasks);
    assert.equal(peak, 2);
  });

  it("enforces rate limit across the rolling window", async () => {
    const pool = createPool({ concurrency: 4, rateLimit: 2, windowMs: 80 });
    const started: number[] = [];
    const t0 = Date.now();
    const jobs = Array.from({ length: 4 }, () =>
      pool.submit(async () => {
        started.push(Date.now() - t0);
        await sleep(5);
      }),
    );
    await Promise.all(jobs);
    await pool.drain();
    const early = started.filter((t) => t < 50).length;
    assert.ok(early <= 2, `expected <=2 starts in first 50ms, got ${early}`);
    assert.equal(started.length, 4);
  });

  it("rejects when aborted before start", async () => {
    const pool = createPool({ concurrency: 1, rateLimit: 10, windowMs: 1_000 });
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

  it("passes abort to running worker and drain waits", async () => {
    const pool = createPool({ concurrency: 2, rateLimit: 10, windowMs: 1_000 });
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
    assert.equal(pool.size().running, 0);
    assert.equal(pool.size().pending, 0);
  });
});
