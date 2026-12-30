import type { Graph } from "./graph.ts";

export function invalidateDependents(g: Graph, changed: string): Set<string> {
  return new Set([changed]);
}
