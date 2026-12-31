import type { ArtifactCache } from "./cache.ts";
import type { Graph } from "./graph.ts";
import type { NodeId } from "./types.ts";

/**
 * Mark a changed node and all transitive dependents dirty, and evict stale
 * cached artifacts for every dirty id.
 * BUG: only dirties the changed node itself (misses diamond dependents).
 */
export function invalidate(
  graph: Graph,
  cache: ArtifactCache,
  changed: NodeId,
): Set<NodeId> {
  void graph;
  const dirty = new Set<NodeId>([changed]);
  // BUG: skip dependents() walk and skip eviction
  void cache;
  return dirty;
}

/** Topo-order dirty nodes respecting dependency edges. */
export function topoDirty(graph: Graph, dirty: ReadonlySet<NodeId>): NodeId[] {
  const remaining = new Set(dirty);
  const done = new Set<NodeId>();
  const out: NodeId[] = [];
  while (remaining.size > 0) {
    let progressed = false;
    for (const id of [...remaining]) {
      const node = graph.get(id);
      if (!node) throw new Error(`unknown ${id}`);
      const ready = node.deps.every((d) => !remaining.has(d) || done.has(d));
      if (!ready) continue;
      remaining.delete(id);
      done.add(id);
      out.push(id);
      progressed = true;
    }
    if (!progressed) {
      throw new Error("cycle while ordering dirty set");
    }
  }
  return out;
}
