import { linkAbortSignal } from "../core/abort.ts";
import type { JobId } from "../core/types.ts";
import type { Dag } from "./dag.ts";

export type CancelResult = {
  cancelled: JobId[];
};

/**
 * Cancel a node and cascade to all transitive children.
 * Links AbortSignals parent→child and runs cleanup hooks.
 */
export function cancelSubtree(dag: Dag, rootId: JobId): CancelResult {
  const root = dag.get(rootId);
  if (!root) return { cancelled: [] };

  const cancelled: JobId[] = [];
  const stack: JobId[] = [rootId];
  const seen = new Set<JobId>();

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = dag.get(id);
    if (!node) continue;

    // Enqueue children first so re-entrant abort listeners cannot hide them
    // from this invocation's result set.
    for (const childId of dag.children(id)) {
      const child = dag.get(childId);
      if (child) {
        linkAbortSignal(node.controller.signal, child.controller);
        stack.push(childId);
      }
    }

    if (node.status === "done") continue;

    if (node.status !== "cancelled") {
      // Mark cancelled before abort() so nested listeners see a stable status.
      node.status = "cancelled";
      try {
        node.cleanup?.();
      } catch {
        // cleanup must not throw out of cancel
      }
      if (!node.controller.signal.aborted) {
        node.controller.abort();
      }
    }
    cancelled.push(id);
  }

  return { cancelled };
}

/** Wire parent abort to automatically cascade when parent signal fires. */
export function wireParentCancel(dag: Dag, parentId: JobId): () => void {
  const parent = dag.get(parentId);
  if (!parent) return () => undefined;
  const onAbort = (): void => {
    cancelSubtree(dag, parentId);
  };
  if (parent.controller.signal.aborted) {
    onAbort();
    return () => undefined;
  }
  parent.controller.signal.addEventListener("abort", onAbort, { once: true });
  return () =>
    parent.controller.signal.removeEventListener("abort", onAbort);
}
