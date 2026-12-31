import type { OutboxStore } from "./store.ts";
import type { DomainEvent, IdempotencyKey, OutboxRecord } from "./types.ts";

export type AppendResult = {
  seq: number;
  idempotencyKey: IdempotencyKey;
};

/** Append domain change + outbox row in one atomic transaction. */
export function appendWithOutbox(
  store: OutboxStore,
  event: DomainEvent,
  idempotencyKey: IdempotencyKey,
  options: { simulateCrash?: boolean } = {},
): AppendResult {
  store.begin();
  try {
    const seq = store.nextSeq();
    const record: OutboxRecord = {
      seq,
      idempotencyKey,
      event,
      published: false,
    };
    store.stageDomain(event);
    store.stageOutbox(record);
    if (options.simulateCrash) {
      store.crashBeforeCommit();
    }
    store.commit();
    return { seq, idempotencyKey };
  } catch (err) {
    store.rollback();
    throw err;
  }
}

export function unpublished(store: OutboxStore): OutboxRecord[] {
  return store.listOutbox(true);
}
