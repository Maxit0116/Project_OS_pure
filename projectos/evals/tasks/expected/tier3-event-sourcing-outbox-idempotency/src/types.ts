export type Seq = number;
export type IdempotencyKey = string;

export type DomainEvent = {
  aggregateId: string;
  type: string;
  payload: unknown;
};

export type OutboxRecord = {
  seq: Seq;
  idempotencyKey: IdempotencyKey;
  event: DomainEvent;
  published: boolean;
};

export type ProcessedReceipt = {
  idempotencyKey: IdempotencyKey;
  seq: Seq;
  handledAt: number;
};

export type TxnSnapshot = {
  domain: DomainEvent[];
  outbox: OutboxRecord[];
  processed: ProcessedReceipt[];
  nextSeq: Seq;
};
