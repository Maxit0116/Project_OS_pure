import type { DagNode, NodeId } from "./types.ts";

export type Graph = {
  get(id: NodeId): DagNode | undefined;
  nodes(): readonly DagNode[];
  setContent(id: NodeId, content: string): void;
  dependents(id: NodeId): readonly NodeId[];
};

export function createGraph(nodes: readonly DagNode[]): Graph {
  const byId = new Map<NodeId, DagNode>();
  for (const n of nodes) {
    byId.set(n.id, { ...n, deps: [...n.deps] });
  }

  return {
    get(id) {
      const n = byId.get(id);
      return n ? { ...n, deps: [...n.deps] } : undefined;
    },
    nodes() {
      return [...byId.values()].map((n) => ({ ...n, deps: [...n.deps] }));
    },
    setContent(id, content) {
      const n = byId.get(id);
      if (!n) throw new Error(`unknown node ${id}`);
      byId.set(id, { ...n, content });
    },
    dependents(id) {
      const out: NodeId[] = [];
      for (const n of byId.values()) {
        if (n.deps.includes(id)) out.push(n.id);
      }
      return out;
    },
  };
}
