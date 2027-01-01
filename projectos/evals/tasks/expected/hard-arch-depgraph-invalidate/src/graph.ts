import type { GraphNode, NodeId } from "./types.ts";

export class DepGraph {
  #nodes = new Map<NodeId, GraphNode>();

  addNode(id: NodeId): void {
    if (!this.#nodes.has(id)) {
      this.#nodes.set(id, { id, deps: [], version: 0, valid: true });
    }
  }

  addEdge(from: NodeId, toDep: NodeId): { ok: true } | { ok: false; reason: string } {
    this.addNode(from);
    this.addNode(toDep);
    const node = this.#nodes.get(from)!;
    if (node.deps.includes(toDep)) return { ok: true };
    if (this.#wouldCycle(from, toDep)) {
      return { ok: false, reason: "cycle" };
    }
    node.deps.push(toDep);
    return { ok: true };
  }

  get(id: NodeId): GraphNode | undefined {
    const n = this.#nodes.get(id);
    return n ? { ...n, deps: [...n.deps] } : undefined;
  }

  dependents(id: NodeId): NodeId[] {
    return this.#transitiveDependents(id);
  }

  all(): GraphNode[] {
    return [...this.#nodes.values()]
      .map((n) => ({ ...n, deps: [...n.deps] }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  mark(id: NodeId, patch: Partial<Pick<GraphNode, "version" | "valid">>): void {
    const n = this.#nodes.get(id);
    if (!n) return;
    if (patch.version !== undefined) n.version = patch.version;
    if (patch.valid !== undefined) n.valid = patch.valid;
  }

  #wouldCycle(from: NodeId, toDep: NodeId): boolean {
    // Adding from→toDep cycles if from is reachable from toDep.
    const stack = [toDep];
    const seen = new Set<NodeId>();
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === from) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const node = this.#nodes.get(cur);
      if (!node) continue;
      for (const d of node.deps) stack.push(d);
    }
    return false;
  }

  #transitiveDependents(id: NodeId): NodeId[] {
    const out = new Set<NodeId>();
    const stack = [id];
    const seen = new Set<NodeId>();
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const node of this.#nodes.values()) {
        if (node.deps.includes(cur) && !out.has(node.id)) {
          out.add(node.id);
          stack.push(node.id);
        }
      }
    }
    return [...out].sort();
  }
}
