import type { Graph } from "./graph.ts";
import { topoSort } from "./topo.ts";

/**
 * When `changed` updates, invalidate it and all nodes that transitively
 * depend on it. BUG: only invalidates the changed node itself.
 */
export function invalidate(g: Graph, changed: string): Set<string> {
  const out = new Set<string>([changed]);
  return out;
}

export function schedule(g: Graph, changed: string): string[] {
  const dirty = invalidate(g, changed);
  const sorted = topoSort(g);
  if (!sorted.ok) return [...dirty];
  return sorted.order.filter((n) => dirty.has(n));
}
