import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DepGraph, Scheduler, invalidate } from "./src/index.ts";

describe("depgraph invalidate", () => {
  it("detects multi-node cycles on addEdge", () => {
    const g = new DepGraph();
    assert.equal(g.addEdge("a", "b").ok, true);
    assert.equal(g.addEdge("b", "c").ok, true);
    assert.equal(g.addEdge("c", "a").ok, false);
  });

  it("invalidates transitive dependents only", () => {
    const g = new DepGraph();
    g.addEdge("app", "lib");
    g.addEdge("lib", "core");
    g.addEdge("other", "core");
    // Ensure mark exists after gold; for broken, invalidate under-invalidates.
    const touched = invalidate(g, "core");
    assert.deepEqual(touched, ["app", "core", "lib", "other"]);
    assert.equal(g.get("core")?.valid, false);
    assert.equal(g.get("lib")?.valid, false);
    assert.equal(g.get("app")?.valid, false);
    assert.equal(g.get("other")?.valid, false);
  });

  it("topo rebuild bumps versions in dependency order", () => {
    const g = new DepGraph();
    g.addEdge("ui", "api");
    g.addEdge("api", "db");
    const sched = new Scheduler(g);
    const order = sched.topoSort();
    assert.ok(Array.isArray(order));
    if (!Array.isArray(order)) return;
    assert.deepEqual(order, ["db", "api", "ui"]);
    const before = g.get("ui")!.version;
    sched.rebuild("db");
    assert.equal(g.get("db")!.valid, true);
    assert.equal(g.get("api")!.version, before + 1);
    assert.equal(g.get("ui")!.version, before + 1);
    assert.equal(g.get("db")!.version, before + 1);
  });
});
