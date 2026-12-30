import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addEdge,
  createGraph,
  invalidate,
  schedule,
  topoSort,
} from "./src/index.ts";

describe("topo scheduler", () => {
  it("toposorts dependencies before dependents", () => {
    const g = createGraph();
    // app → util → core  (app depends on util, util depends on core)
    addEdge(g, "app", "util");
    addEdge(g, "util", "core");
    const r = topoSort(g);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.ok(r.order.indexOf("core") < r.order.indexOf("util"));
    assert.ok(r.order.indexOf("util") < r.order.indexOf("app"));
  });

  it("detects cycles", () => {
    const g = createGraph();
    addEdge(g, "a", "b");
    addEdge(g, "b", "a");
    const r = topoSort(g);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.ok(r.cycle.includes("a") && r.cycle.includes("b"));
  });

  it("partial invalidation walks reverse deps", () => {
    const g = createGraph();
    addEdge(g, "app", "util");
    addEdge(g, "util", "core");
    addEdge(g, "cli", "util");
    const dirty = invalidate(g, "core");
    assert.deepEqual([...dirty].sort(), ["app", "cli", "core", "util"]);
  });

  it("schedule returns dirty nodes in topo order", () => {
    const g = createGraph();
    addEdge(g, "app", "util");
    addEdge(g, "util", "core");
    const order = schedule(g, "core");
    assert.deepEqual(order, ["core", "util", "app"]);
  });
});
