import type { Graph } from "./graph.ts";

export type TopoResult =
  | { ok: true; order: string[] }
  | { ok: false; cycle: string[] };

export function topoSort(g: Graph): TopoResult {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const order: string[] = [];
  const cycle: string[] = [];

  function visit(node: string): boolean {
    if (visited.has(node)) return true;
    if (visiting.has(node)) {
      cycle.push(node);
      return false;
    }
    visiting.add(node);
    for (const dep of g.get(node) ?? []) {
      if (!visit(dep)) {
        cycle.push(node);
        return false;
      }
    }
    visiting.delete(node);
    visited.add(node);
    order.push(node);
    return true;
  }

  for (const node of g.keys()) {
    if (!visit(node)) {
      return { ok: false, cycle: [...new Set(cycle.reverse())] };
    }
  }
  return { ok: true, order };
}
