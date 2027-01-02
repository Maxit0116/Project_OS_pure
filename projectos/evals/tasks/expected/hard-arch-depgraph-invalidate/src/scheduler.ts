import type { DepGraph } from "./graph.ts";
import type { NodeId } from "./types.ts";
import { invalidate } from "./invalidate.ts";

export class Scheduler {
  readonly graph: DepGraph;

  constructor(graph: DepGraph) {
    this.graph = graph;
  }

  topoSort(): NodeId[] | { error: "cycle" } {
    const nodes = this.graph.all();
    const pending = new Map(nodes.map((n) => [n.id, new Set(n.deps)]));
    const ready = [...pending.entries()]
      .filter(([, deps]) => deps.size === 0)
      .map(([id]) => id)
      .sort();
    const order: NodeId[] = [];
    while (ready.length) {
      const id = ready.shift()!;
      order.push(id);
      for (const [other, deps] of pending) {
        if (!deps.has(id)) continue;
        deps.delete(id);
        if (deps.size === 0 && !order.includes(other) && !ready.includes(other)) {
          ready.push(other);
          ready.sort();
        }
      }
    }
    if (order.length !== nodes.length) return { error: "cycle" };
    return order;
  }

  rebuild(changed: NodeId): NodeId[] {
    const invalidated = invalidate(this.graph, changed);
    const order = this.topoSort();
    if (!Array.isArray(order)) return invalidated;
    for (const id of order) {
      if (!invalidated.includes(id)) continue;
      const n = this.graph.get(id);
      if (!n) continue;
      this.graph.mark(id, { valid: true, version: n.version + 1 });
    }
    return invalidated;
  }
}
