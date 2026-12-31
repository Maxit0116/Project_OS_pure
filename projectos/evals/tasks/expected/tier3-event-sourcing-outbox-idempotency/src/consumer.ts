import type { OutboxStore } from "./store.ts";
import type { OutboxRecord } from "./types.ts";

export type HandleFn = (record: OutboxRecord) => Promise<void> | void;

/** Idempotent outbox consumer — dedupes by idempotency key before handling. */
export async function consumeOnce(
  store: OutboxStore,
  handler: HandleFn,
  now: () => number = () => Date.now(),
): Promise<number> {
  const batch = store.listOutbox(true);
  let handled = 0;
  for (const record of batch) {
    if (store.findProcessed(record.idempotencyKey)) {
      store.markPublished(record.seq);
      continue;
    }
    await handler(record);
    store.rememberProcessed({
      idempotencyKey: record.idempotencyKey,
      seq: record.seq,
      handledAt: now(),
    });
    store.markPublished(record.seq);
    handled += 1;
  }
  return handled;
}
