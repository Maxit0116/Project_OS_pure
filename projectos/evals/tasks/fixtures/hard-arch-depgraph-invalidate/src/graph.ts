import type { GraphNode, NodeId } from "./types.ts";

/**
 * BUG: addEdge does not detect cycles involving longer paths; dependents()
 * only returns direct dependents.
 */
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
    // BUG: only detects self-loop, misses A→B→C→A.
    if (from === toDep) return { ok: false, reason: "cycle" };
    node.deps.push(toDep);
    return { ok: true };
  }

  get(id: NodeId): GraphNode | undefined {
    const n = this.#nodes.get(id);
    return n ? { ...n, deps: [...n.deps] } : undefined;
  }

  dependents(id: NodeId): NodeId[] {
    const out: NodeId[] = [];
    for (const node of this.#nodes.values()) {
      if (node.deps.includes(id)) out.push(node.id);
    }
    return out.sort();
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
}
