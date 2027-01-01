import type { DepGraph } from "./graph.ts";
import type { NodeId } from "./types.ts";

export function invalidate(
  graph: DepGraph,
  id: NodeId,
  _opts?: { deep?: boolean },
): NodeId[] {
  const node = graph.get(id);
  if (!node) return [];
  const targets = [id, ...graph.dependents(id)];
  for (const t of targets) {
    graph.mark(t, { valid: false });
  }
  return [...new Set(targets)].sort();
}
