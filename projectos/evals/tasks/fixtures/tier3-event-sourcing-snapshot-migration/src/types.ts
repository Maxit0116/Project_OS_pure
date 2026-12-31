export type EventV1 = {
  schema: 1;
  seq: number;
  kind: "credit" | "debit";
  amount: number;
};

export type EventV2 = {
  schema: 2;
  seq: number;
  kind: "credit" | "debit";
  amountCents: number;
};

export type StoredEvent = EventV1 | EventV2;

export type LedgerSnapshot = {
  throughSeq: number;
  balanceCents: number;
};

export type ApplyResult = { balanceCents: number };