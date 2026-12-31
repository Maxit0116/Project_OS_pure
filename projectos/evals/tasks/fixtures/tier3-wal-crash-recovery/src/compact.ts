import { createWal, decodeAll } from "./wal.ts";
import type { Checkpoint, WalRecord } from "./types.ts";

/**
 * Compaction + checkpoint.
 * BUG: checkpoint throughSeq is off-by-one / includes torn records, and
 * compact keeps the whole log instead of truncating through the checkpoint.
 */
export function buildCheckpoint(records: readonly WalRecord[]): Checkpoint {
  const last = records[records.length - 1];
  return {
    // BUG: throughSeq claims one past last when empty-ish / wrong when torn
    throughSeq: last ? last.seq + 1 : 0,
    snapshot: records.map((r) => r.payload).join("|"),
  };
}

export function compactAfterCheckpoint(
  buf: Uint8Array,
  checkpoint: Checkpoint,
): Uint8Array {
  const records = decodeAll(buf);
  // BUG: filters with >= instead of > so boundary record is duplicated later
  const tail = records.filter((r) => r.seq >= checkpoint.throughSeq);
  const wal = createWal();
  for (const r of tail) {
    wal.append(r.payload);
  }
  return wal.bytes();
}

export function replay(checkpoint: Checkpoint, tail: readonly WalRecord[]): string {
  const parts = checkpoint.snapshot === "" ? [] : checkpoint.snapshot.split("|");
  for (const r of tail) {
    // BUG: does not skip records already covered by throughSeq
    parts.push(r.payload);
  }
  return parts.join("|");
}
