import type {
  DomainEvent,
  OutboxRecord,
  ProcessedReceipt,
  Seq,
  TxnSnapshot,
} from "./types.ts";

/** In-memory transactional store with atomic commit/rollback. */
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
  /** Seq values reserved during an open txn; rolled back on abort. */
  let reservedSeq = 0;

  return {
    begin() {
      if (open) throw new Error("txn already open");
      open = true;
      stagedDomain = [];
      stagedOutbox = [];
      crash = false;
      reservedSeq = 0;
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
      if (crash) {
        // Atomic abort: nothing durable; rewind reserved seq counters.
        nextSeq -= reservedSeq;
        open = false;
        stagedDomain = [];
        stagedOutbox = [];
        crash = false;
        reservedSeq = 0;
        return;
      }
      domain = [...domain, ...stagedDomain];
      outbox = [...outbox, ...stagedOutbox];
      open = false;
      stagedDomain = [];
      stagedOutbox = [];
      crash = false;
      reservedSeq = 0;
    },
    rollback() {
      if (open) nextSeq -= reservedSeq;
      open = false;
      stagedDomain = [];
      stagedOutbox = [];
      crash = false;
      reservedSeq = 0;
    },
    nextSeq() {
      const seq = nextSeq;
      nextSeq += 1;
      if (open) reservedSeq += 1;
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
      const existing = processed.findIndex(
        (p) => p.idempotencyKey === receipt.idempotencyKey,
      );
      if (existing >= 0) {
        processed[existing] = { ...receipt };
      } else {
        processed.push({ ...receipt });
      }
    },
    findProcessed(key) {
      const found = processed.find((p) => p.idempotencyKey === key);
      return found ? { ...found } : undefined;
    },
    listProcessed() {
      return processed.map((p) => ({ ...p }));
    },
    listDomain() {
      return domain.map((e) => ({ ...e }));
    },
    snapshot() {
      const snap: TxnSnapshot = {
        domain: domain.map((e) => ({ ...e })),
        outbox: outbox.map((r) => ({ ...r, event: { ...r.event } })),
        processed: processed.map((p) => ({ ...p })),
        nextSeq,
      };
      return JSON.stringify(snap);
    },
    restore(raw) {
      const snap = JSON.parse(raw) as TxnSnapshot;
      domain = (snap.domain ?? []).map((e) => ({ ...e }));
      outbox = (snap.outbox ?? []).map((r) => ({
        ...r,
        event: { ...r.event },
      }));
      processed = (snap.processed ?? []).map((p) => ({ ...p }));
      nextSeq = snap.nextSeq ?? 1;
    },
  };
}
