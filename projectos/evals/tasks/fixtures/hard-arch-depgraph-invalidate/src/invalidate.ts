import type { DepGraph } from "./graph.ts";
import type { NodeId } from "./types.ts";

/**
 * BUG: only invalidates the node itself (not transitive dependents).
 */
export function invalidate(
  graph: DepGraph,
  id: NodeId,
  _opts?: { deep?: boolean },
): NodeId[] {
  const node = graph.get(id);
  if (!node) return [];
  graph.mark(id, { valid: false });
  return [id];
}
