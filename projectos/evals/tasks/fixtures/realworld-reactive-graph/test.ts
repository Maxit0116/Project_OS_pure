import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGraph, getComputeCount } from "./src/index.ts";
import type { Computed } from "./src/index.ts";

describe("reactive graph", () => {
  it("cell and computed basic read", () => {
    const g = createGraph();
    const a = g.cell(2);
    const b = g.computed(() => a.get() * 10);
    assert.equal(b.get(), 20);
    a.set(3);
    assert.equal(b.get(), 30);
  });

  it("diamond dependency is glitch-free (one D recompute per A set)", () => {
    const g = createGraph();
    const a = g.cell(1);
    const b = g.computed(() => a.get() + 1);
    const c = g.computed(() => a.get() + 2);
    let dRuns = 0;
    const d = g.computed(() => {
      dRuns += 1;
      return b.get() + c.get();
    });
    d.get();
    const before = dRuns;
    a.set(5);
    d.get();
    assert.equal(dRuns - before, 1);
    assert.equal(d.get(), (5 + 1) + (5 + 2));
  });

  it("reports cycles with a clear error", () => {
    const g = createGraph();
    const a = g.cell(0);
    let loop!: Computed<number>;
    loop = g.computed(() => {
      if (a.get() >= 0) return loop.get() + 1;
      return 0;
    });
    a.set(1);
    assert.throws(
      () => loop.get(),
      (e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        return /cycle/i.test(msg);
      },
    );
  });

  it("memoizes computed until dependencies change", () => {
    const g = createGraph();
    const a = g.cell("x");
    const c = g.computed(() => a.get().length);
    c.get();
    const count1 = getComputeCount(c);
    c.get();
    const count2 = getComputeCount(c);
    assert.equal(count2, count1);
    a.set("longer");
    c.get();
    assert.equal(getComputeCount(c), count1 + 1);
  });
});