import type { Graph } from "./graph.ts";
import { topoSort } from "./topo.ts";
import type { RunDAGOptions, RunDAGResult, NodeOutcome } from "./types.ts";

function depFailed(g: Graph, node: string, failed: Set<string>): boolean {
  for (const dep of g.get(node) ?? []) {
    if (failed.has(dep)) return true;
  }
  return false;
}

export async function runDAG(g: Graph, opts: RunDAGOptions): Promise<RunDAGResult> {
  const sorted = topoSort(g);
  if (!sorted.ok) {
    return { ok: false, order: [], failedNodes: [...sorted.cycle] };
  }
  const order: string[] = [];
  const failed = new Set<string>();
  let aborted = false;

  for (const node of sorted.order) {
    if (opts.mode === "fail-fast" && aborted) {
      failed.add(node);
      continue;
    }
    if (depFailed(g, node, failed)) {
      failed.add(node);
      continue;
    }
    const runner = opts.runners[node];
    if (!runner) {
      order.push(node);
      continue;
    }
    const out: NodeOutcome = await runner();
    order.push(node);
    if (!out.ok) {
      failed.add(node);
      if (opts.mode === "fail-fast") aborted = true;
    }
  }

  if (failed.size === 0) return { ok: true, order };
  return { ok: false, order, failedNodes: [...failed] };
}
