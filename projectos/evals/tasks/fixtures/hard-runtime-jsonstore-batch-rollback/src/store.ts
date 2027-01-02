import type { BatchOp, BatchResult, Row } from "./types.ts";

/**
 * In-memory JSON store with broken transactional batch semantics.
 *
 * BUGS:
 * - applyBatch writes ops immediately (no staging) so a mid-batch crash
 *   leaves partial mutations.
 * - Retrying the same batchId double-applies instead of being idempotent.
 */
export function createJsonStore(initial: readonly Row[] = []) {
  const rows = new Map<string, number>();
  for (const row of initial) rows.set(row.id, row.value);
  const seenBatches = new Set<string>();

  function snapshot(): Row[] {
    return [...rows.entries()]
      .map(([id, value]) => ({ id, value }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  function get(id: string): number | undefined {
    return rows.get(id);
  }

  function applyBatch(
    batchId: string,
    ops: readonly BatchOp[],
    opts?: { crashAfter?: number },
  ): BatchResult {
    // BUG: ignore prior batchId — no idempotent short-circuit.
    void seenBatches;
    let applied = 0;
    for (const op of ops) {
      if (opts?.crashAfter !== undefined && applied >= opts.crashAfter) {
        return { ok: false, applied, reason: "crash" };
      }
      if (op.type === "put") {
        rows.set(op.id, op.value);
      } else {
        rows.delete(op.id);
      }
      applied += 1;
    }
    seenBatches.add(batchId);
    return { ok: true, applied };
  }

  return { snapshot, get, applyBatch };
}
