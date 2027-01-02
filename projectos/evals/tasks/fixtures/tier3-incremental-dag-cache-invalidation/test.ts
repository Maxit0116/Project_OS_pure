import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildIncremental,
  createCache,
  createGraph,
  invalidate,
} from "./src/index.ts";

/** Diamond: A → B → D, A → C → D */
function diamond() {
  return createGraph([
    { id: "A", deps: [], content: "a1" },
    { id: "B", deps: ["A"], content: "b1" },
    { id: "C", deps: ["A"], content: "c1" },
    { id: "D", deps: ["B", "C"], content: "d1" },
  ]);
}

describe("tier3 incremental dag cache invalidation", () => {
  it("content-hash memoization includes dependency hashes", () => {
    const graph = diamond();
    const cache = createCache();
    const first = buildIncremental(graph, cache, null);
    assert.deepEqual([...first.built].sort(), ["A", "B", "C", "D"]);
    const d1 = first.artifacts.get("D")!.output;

    // Rebuild with no edits → full cache hits.
    const second = buildIncremental(graph, cache, null);
    // After a full dirty rebuild with identical content, hits are fine;
    // changing only A must change D even when B/C/D local content is unchanged.
    graph.setContent("A", "a2");
    const third = buildIncremental(graph, cache, "A");
    assert.ok(third.built.includes("D"), "D must rebuild when A changes");
    const d2 = third.artifacts.get("D")!.output;
    assert.notEqual(d1, d2);
    assert.ok(d2.includes("a2"));
  });

  it("diamond dirty propagation marks all transitive dependents", () => {
    const graph = diamond();
    const cache = createCache();
    buildIncremental(graph, cache, null);
    graph.setContent("A", "aX");
    const dirty = invalidate(graph, cache, "A");
    assert.deepEqual([...dirty].sort(), ["A", "B", "C", "D"]);
  });

  it("evicts stale artifacts for dirty nodes", () => {
    const graph = diamond();
    const cache = createCache();
    const first = buildIncremental(graph, cache, null);
    const oldDHash = first.artifacts.get("D")!.hash;
    assert.equal(cache.allFor("D").length, 1);

    graph.setContent("A", "a-new");
    buildIncremental(graph, cache, "A");
    // After invalidation+rebuild, the old D hash must be gone.
    assert.equal(
      cache.allFor("D").some((a) => a.hash === oldDHash),
      false,
    );
    assert.equal(cache.allFor("D").length, 1);
  });
});
