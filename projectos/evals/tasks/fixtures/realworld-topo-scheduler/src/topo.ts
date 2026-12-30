import type { Graph } from "./graph.ts";

export type TopoResult =
  | { ok: true; order: string[] }
  | { ok: false; cycle: string[] };

/** BUG: does not detect cycles; DFS order is wrong for dependents-first. */
export function topoSort(g: Graph): TopoResult {
  const order: string[] = [];
  const seen = new Set<string>();
  for (const [node, deps] of g) {
    for (const d of deps) {
      if (!seen.has(d)) {
        seen.add(d);
        order.push(d);
      }
    }
    if (!seen.has(node)) {
      seen.add(node);
      order.push(node);
    }
  }
  return { ok: true, order };
}
