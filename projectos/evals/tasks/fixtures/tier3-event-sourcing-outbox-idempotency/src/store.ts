import type {
  DomainEvent,
  OutboxRecord,
  ProcessedReceipt,
  Seq,
  TxnSnapshot,
} from "./types.ts";

/**
 * In-memory transactional store.
 * BUGS:
 * - commit is not atomic: domain write can land without the matching outbox row
 * - processed receipts are not restored from snapshot
 */
export type OutboxStore = {
  begin(): void;
  stageDomain(event: DomainEvent): void;
  stageOutbox(record: OutboxRecord): void;
  /** Simulate crash between staged ops before durable commit. */
  crashBeforeCommit(): void;
  commit(): void;
  rollback(): void;
  nextSeq(): Seq;
  listOutbox(unpublishedOnly?: boolean): OutboxRecord[];
  markPublished(seq: Seq): void;
  rememberProcessed(receipt: ProcessedReceipt): void;
  findProcessed(key: string): ProcessedReceipt | undefined;
  listProcessed(): ProcessedReceipt[];
  listDomain(): DomainEvent[];
  snapshot(): string;
  restore(raw: string): void;
};

export function createOutboxStore(): OutboxStore {
  let domain: DomainEvent[] = [];
  let outbox: OutboxRecord[] = [];
  let processed: ProcessedReceipt[] = [];
  let nextSeq = 1;

  let open = false;
  let stagedDomain: DomainEvent[] = [];
  let stagedOutbox: OutboxRecord[] = [];
  let crash = false;

  return {
    begin() {
      if (open) throw new Error("txn already open");
      open = true;
      stagedDomain = [];
      stagedOutbox = [];
      crash = false;
    },
    stageDomain(event) {
      if (!open) throw new Error("no txn");
      stagedDomain.push(event);
    },
    stageOutbox(record) {
      if (!open) throw new Error("no txn");
      stagedOutbox.push(record);
    },
    crashBeforeCommit() {
      crash = true;
    },
    commit() {
      if (!open) throw new Error("no txn");
      // BUG: partial apply — domain lands, outbox dropped when crash flag set
      domain = [...domain, ...stagedDomain];
      if (!crash) {
        outbox = [...outbox, ...stagedOutbox];
      }
      open = false;
      stagedDomain = [];
      stagedOutbox = [];
      crash = false;
    },
    rollback() {
      open = false;
      stagedDomain = [];
      stagedOutbox = [];
      crash = false;
    },
    nextSeq() {
      const seq = nextSeq;
      nextSeq += 1;
      return seq;
    },
    listOutbox(unpublishedOnly = false) {
      return outbox
        .filter((r) => (unpublishedOnly ? !r.published : true))
        .map((r) => ({ ...r, event: { ...r.event } }));
    },
    markPublished(seq) {
      outbox = outbox.map((r) =>
        r.seq === seq ? { ...r, published: true } : r,
      );
    },
    rememberProcessed(receipt) {
      processed.push({ ...receipt });
    },
    findProcessed(key) {
      return processed.find((p) => p.idempotencyKey === key);
    },
    listProcessed() {
      return processed.map((p) => ({ ...p }));
    },
    listDomain() {
      return domain.map((e) => ({ ...e }));
    },
    snapshot() {
      const snap: TxnSnapshot = {
        domain: [...domain],
        outbox: [...outbox],
        processed: [...processed],
        nextSeq,
      };
      return JSON.stringify(snap);
    },
    restore(raw) {
      const snap = JSON.parse(raw) as TxnSnapshot;
      domain = [...(snap.domain ?? [])];
      outbox = [...(snap.outbox ?? [])];
      // BUG: drop processed on restore
      processed = [];
      nextSeq = snap.nextSeq ?? 1;
    },
  };
}
