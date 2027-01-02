import { createWal, decodeAll } from "./wal.ts";
import type { Checkpoint, WalRecord } from "./types.ts";

export function buildCheckpoint(records: readonly WalRecord[]): Checkpoint {
  const last = records[records.length - 1];
  return {
    throughSeq: last ? last.seq : 0,
    snapshot: records.map((r) => r.payload).join("|"),
  };
}

export function compactAfterCheckpoint(
  buf: Uint8Array,
  checkpoint: Checkpoint,
): Uint8Array {
  const records = decodeAll(buf);
  const tail = records.filter((r) => r.seq > checkpoint.throughSeq);
  const wal = createWal();
  for (const r of tail) {
    wal.append(r.payload);
  }
  return wal.bytes();
}

/**
 * Tail frames are already post-checkpoint (possibly re-sequenced after
 * compaction). Append them onto the checkpoint snapshot without seq filters.
 */
export function replay(
  checkpoint: Checkpoint,
  tail: readonly WalRecord[],
): string {
  const parts = checkpoint.snapshot === "" ? [] : checkpoint.snapshot.split("|");
  for (const r of tail) {
    parts.push(r.payload);
  }
  return parts.join("|");
}
