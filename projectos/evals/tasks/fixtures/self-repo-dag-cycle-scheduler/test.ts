import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addEdge,
  createGraph,
  invalidateDependents,
  runDAG,
  topoSort,
} from "./src/index.ts";

describe("self-repo dag cycle scheduler", () => {
  it("toposorts dependencies before dependents", () => {
    const g = createGraph();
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

  it("invalidateDependents walks reverse transitive closure", () => {
    const g = createGraph();
    addEdge(g, "app", "util");
    addEdge(g, "util", "core");
    addEdge(g, "cli", "util");
    const dirty = invalidateDependents(g, "core");
    assert.deepEqual([...dirty].sort(), ["app", "cli", "core", "util"]);
  });

  it("runDAG executes runners in topo order", async () => {
    const g = createGraph();
    addEdge(g, "b", "a");
    const order: string[] = [];
    const r = await runDAG(g, {
      mode: "continue",
      runners: {
        a: async () => {
          order.push("a");
          return { ok: true as const };
        },
        b: async () => {
          order.push("b");
          return { ok: true as const };
        },
      },
    });
    assert.equal(r.ok, true);
    assert.deepEqual(order, ["a", "b"]);
  });

  it("fail-fast stops scheduling after first failure", async () => {
    const g = createGraph();
    addEdge(g, "b", "a");
    addEdge(g, "c", "b");
    const ran: string[] = [];
    const r = await runDAG(g, {
      mode: "fail-fast",
      runners: {
        a: async () => {
          ran.push("a");
          return { ok: true as const };
        },
        b: async () => {
          ran.push("b");
          return { ok: false as const, error: "boom" };
        },
        c: async () => {
          ran.push("c");
          return { ok: true as const };
        },
      },
    });
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.deepEqual(r.failedNodes.sort(), ["b", "c"]);
    assert.deepEqual(ran.sort(), ["a", "b"]);
  });

  it("continue mode propagates failure to reverse dependents", async () => {
    const g = createGraph();
    addEdge(g, "b", "a");
    addEdge(g, "c", "b");
    const ran: string[] = [];
    const r = await runDAG(g, {
      mode: "continue",
      runners: {
        a: async () => {
          ran.push("a");
          return { ok: false as const, error: "x" };
        },
        b: async () => {
          ran.push("b");
          return { ok: true as const };
        },
        c: async () => {
          ran.push("c");
          return { ok: true as const };
        },
      },
    });
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.deepEqual(r.failedNodes.sort(), ["a", "b", "c"]);
    assert.deepEqual(ran, ["a"]);
  });
});
