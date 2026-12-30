import type { Graph } from "./graph.ts";
import type { RunDAGOptions, RunDAGResult } from "./types.ts";

/** BUG: arbitrary order, no dep propagation, fail-fast ignored. */
export async function runDAG(g: Graph, opts: RunDAGOptions): Promise<RunDAGResult> {
  const order: string[] = [];
  const failed: string[] = [];
  for (const node of g.keys()) {
    const runner = opts.runners[node];
    if (runner) {
      const out = await runner();
      if (!out.ok) failed.push(node);
    }
    order.push(node);
  }
  if (failed.length) return { ok: false, order, failedNodes: failed };
  return { ok: true, order };
}
