import type { JobId } from "../core/types.ts";
import type { Dag } from "./dag.ts";

export type CancelResult = {
  cancelled: JobId[];
};

/** BUG: does not cascade to children or run cleanup. */
export function cancelSubtree(dag: Dag, rootId: JobId): CancelResult {
  const root = dag.get(rootId);
  if (!root) return { cancelled: [] };
  if (!root.controller.signal.aborted) {
    root.controller.abort();
  }
  root.status = "cancelled";
  return { cancelled: [rootId] };
}

/** BUG: wiring is a no-op. */
export function wireParentCancel(_dag: Dag, _parentId: JobId): () => void {
  return () => undefined;
}
