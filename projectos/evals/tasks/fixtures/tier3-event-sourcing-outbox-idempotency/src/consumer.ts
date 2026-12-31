import type { OutboxStore } from "./store.ts";
import type { OutboxRecord } from "./types.ts";

export type HandleFn = (record: OutboxRecord) => Promise<void> | void;

/**
 * Idempotent outbox consumer.
 * BUGS:
 * - does not short-circuit on already-processed idempotency keys
 * - marks published before handler succeeds
 */
export async function consumeOnce(
  store: OutboxStore,
  handler: HandleFn,
  now: () => number = () => Date.now(),
): Promise<number> {
  const batch = store.listOutbox(true);
  let handled = 0;
  for (const record of batch) {
    // BUG: ignore processed receipts → redelivery double-invokes handler
    store.markPublished(record.seq);
    await handler(record);
    store.rememberProcessed({
      idempotencyKey: record.idempotencyKey,
      seq: record.seq,
      handledAt: now(),
    });
    handled += 1;
  }
  return handled;
}
