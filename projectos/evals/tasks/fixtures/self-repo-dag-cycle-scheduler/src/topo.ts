import type { Graph } from "./graph.ts";

export type TopoResult =
  | { ok: true; order: string[] }
  | { ok: false; cycle: string[] };

/** BUG: wrong order; never detects cycles. */
export function topoSort(g: Graph): TopoResult {
  const order: string[] = [];
  for (const node of g.keys()) order.push(node);
  return { ok: true, order };
}
