import type { OutboxStore } from "./store.ts";
import type { DomainEvent, IdempotencyKey, OutboxRecord } from "./types.ts";

export type AppendResult = {
  seq: number;
  idempotencyKey: IdempotencyKey;
};

/**
 * Append domain change + outbox row in one transaction.
 * BUG: does not roll back when crashBeforeCommit is set — leaves inconsistent state.
 */
export function appendWithOutbox(
  store: OutboxStore,
  event: DomainEvent,
  idempotencyKey: IdempotencyKey,
  options: { simulateCrash?: boolean } = {},
): AppendResult {
  store.begin();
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
  // BUG: always commit even after crash staging → partial durable state
  store.commit();
  return { seq, idempotencyKey };
}

export function unpublished(store: OutboxStore): OutboxRecord[] {
  return store.listOutbox(true);
}
