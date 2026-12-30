import type { JobId } from "../core/types.ts";
import type { DagNode } from "./types.ts";

export type Dag = {
  add(id: JobId, deps?: JobId[]): DagNode;
  get(id: JobId): DagNode | undefined;
  children(id: JobId): JobId[];
  nodes(): DagNode[];
};

export function createDag(): Dag {
  const map = new Map<JobId, DagNode>();

  return {
    add(id, deps = []) {
      const node: DagNode = {
        id,
        deps: [...deps],
        status: "pending",
        controller: new AbortController(),
      };
      map.set(id, node);
      return node;
    },
    get: (id) => map.get(id),
    children(id) {
      const out: JobId[] = [];
      for (const n of map.values()) {
        if (n.deps.includes(id)) out.push(n.id);
      }
      return out;
    },
    nodes: () => [...map.values()],
  };
}
