import type { OutboxStore } from "./store.ts";
import type { OutboxRecord } from "./types.ts";

/** Crash-replay: deliver unpublished outbox rows in deterministic seq order. */
export function replayUnpublished(store: OutboxStore): OutboxRecord[] {
  const rows = store.listOutbox(true);
  return [...rows].sort((a, b) => a.seq - b.seq);
}

/**
 * After restore, ensure processed set + unpublished outbox stay consistent:
 * any seq already processed must not reappear as unpublished.
 */
export function reconcileAfterRestore(store: OutboxStore): void {
  const processedKeys = new Set(
    store.listProcessed().map((p) => p.idempotencyKey),
  );
  for (const row of store.listOutbox(true)) {
    if (processedKeys.has(row.idempotencyKey)) {
      store.markPublished(row.seq);
    }
  }
}
