import type { BatchOp, BatchResult, Row } from "./types.ts";

/**
 * Transactional JSON store: stage ops, commit only on full success, remember
 * completed batchIds for idempotent retries.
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
    if (seenBatches.has(batchId)) {
      return { ok: true, applied: 0, reason: "idempotent" };
    }

    const staged = new Map(rows);
    let applied = 0;
    for (const op of ops) {
      if (opts?.crashAfter !== undefined && applied >= opts.crashAfter) {
        // Discard staged mutations — durable map unchanged.
        return { ok: false, applied, reason: "crash" };
      }
      if (op.type === "put") {
        staged.set(op.id, op.value);
      } else {
        staged.delete(op.id);
      }
      applied += 1;
    }

    rows.clear();
    for (const [id, value] of staged) rows.set(id, value);
    seenBatches.add(batchId);
    return { ok: true, applied };
  }

  return { snapshot, get, applyBatch };
}
