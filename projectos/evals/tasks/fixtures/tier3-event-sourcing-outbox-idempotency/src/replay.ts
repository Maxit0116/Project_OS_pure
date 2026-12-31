import type { OutboxStore } from "./store.ts";
import type { OutboxRecord } from "./types.ts";

/**
 * Crash-replay: deliver unpublished outbox rows in deterministic seq order.
 * BUG: sorts by idempotencyKey instead of seq, breaking causal order.
 */
export function replayUnpublished(store: OutboxStore): OutboxRecord[] {
  const rows = store.listOutbox(true);
  return [...rows].sort((a, b) =>
    a.idempotencyKey < b.idempotencyKey
      ? -1
      : a.idempotencyKey > b.idempotencyKey
        ? 1
        : 0,
  );
}

/**
 * After restore, ensure processed set + unpublished outbox stay consistent:
 * any seq already processed must not reappear as unpublished.
 * BUG: no-op — leaves published=false for already-processed keys after restore.
 */
export function reconcileAfterRestore(store: OutboxStore): void {
  void store;
}
