import type { DepGraph } from "./graph.ts";
import type { NodeId } from "./types.ts";
import { invalidate } from "./invalidate.ts";

/**
 * BUG: topoSort ignores deps order; rebuild does not bump versions.
 */
export class Scheduler {
  readonly graph: DepGraph;

  constructor(graph: DepGraph) {
    this.graph = graph;
  }

  topoSort(): NodeId[] | { error: "cycle" } {
    const nodes = this.graph.all();
    // BUG: returns insertion/alpha order, not topo order.
    return nodes.map((n) => n.id);
  }

  rebuild(changed: NodeId): NodeId[] {
    const invalidated = invalidate(this.graph, changed);
    for (const id of invalidated) {
      const n = this.graph.get(id);
      if (!n) continue;
      // BUG: restore valid without bumping version.
      this.graph.mark(id, { valid: true, version: n.version });
    }
    return invalidated;
  }
}
