export type Graph = Map<string, Set<string>>;

export function createGraph(): Graph {
  return new Map();
}

export function addNode(g: Graph, id: string): void {
  if (!g.has(id)) g.set(id, new Set());
}

/** Edge: from depends on to (from → to). */
export function addEdge(g: Graph, from: string, to: string): void {
  addNode(g, from);
  addNode(g, to);
  g.get(from)!.add(to);
}
