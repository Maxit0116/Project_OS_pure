import type { Graph } from "./graph.ts";

function reverseAdj(g: Graph): Map<string, Set<string>> {
  const rev = new Map<string, Set<string>>();
  for (const node of g.keys()) rev.set(node, new Set());
  for (const [from, deps] of g) {
    for (const to of deps) {
      if (!rev.has(to)) rev.set(to, new Set());
      rev.get(to)!.add(from);
    }
  }
  return rev;
}

export function invalidateDependents(g: Graph, changed: string): Set<string> {
  const rev = reverseAdj(g);
  const out = new Set<string>();
  const stack = [changed];
  while (stack.length) {
    const n = stack.pop()!;
    if (out.has(n)) continue;
    out.add(n);
    for (const parent of rev.get(n) ?? []) stack.push(parent);
  }
  return out;
}
