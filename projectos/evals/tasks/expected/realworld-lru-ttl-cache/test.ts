import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createCache, fakeClock } from "./src/index.ts";

describe("LRU/TTL cache", () => {
  it("expires entries based on fake clock TTL", async () => {
    const clock = fakeClock(0);
    let loads = 0;
    const cache = createCache({
      capacity: 2,
      ttlMs: 100,
      clock,
      loader: async (k) => {
        loads += 1;
        return `v:${k}:${loads}`;
      },
    });
    assert.equal(await cache.get("a"), "v:a:1");
    clock.advance(50);
    assert.equal(await cache.get("a"), "v:a:1");
    clock.advance(60);
    assert.equal(await cache.get("a"), "v:a:2");
  });

  it("evicts least-recently-used when over capacity", async () => {
    const clock = fakeClock(0);
    const cache = createCache({
      capacity: 2,
      ttlMs: 10_000,
      clock,
      loader: async (k) => k,
    });
    await cache.get("a");
    await cache.get("b");
    await cache.get("a"); // a is MRU
    await cache.get("c"); // should evict b
    let loads = 0;
    const cache2 = createCache({
      capacity: 2,
      ttlMs: 10_000,
      clock,
      loader: async (k) => {
        loads += 1;
        return k + loads;
      },
    });
    await cache2.get("a");
    await cache2.get("b");
    await cache2.get("a");
    await cache2.get("c");
    loads = 0;
    // b was LRU and should have been evicted → reload
    const b = await cache2.get("b");
    assert.equal(loads, 1);
    assert.equal(b, "b1");
  });

  it("protects against load stampede", async () => {
    const clock = fakeClock(0);
    let loads = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const cache = createCache({
      capacity: 4,
      ttlMs: 1000,
      clock,
      loader: async (k) => {
        loads += 1;
        await gate;
        return k;
      },
    });
    const ps = [cache.get("x"), cache.get("x"), cache.get("x")];
    await Promise.resolve();
    assert.equal(loads, 1);
    release();
    assert.deepEqual(await Promise.all(ps), ["x", "x", "x"]);
    assert.equal(loads, 1);
  });
});
