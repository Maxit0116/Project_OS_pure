import { encodeFrame } from "./wal.ts";
import { recoverWal } from "./recover.ts";
import type { Checkpoint, WalRecord } from "./types.ts";

export function buildCheckpoint(records: WalRecord[]): Checkpoint {
  return {
    throughSeq: records.at(-1)?.seq ?? 0,
    snapshot: records.map((r) => r.payload).join("|"),
  };
}

export function compactAfterCheckpoint(
  walBytes: Uint8Array,
  checkpoint: Checkpoint,
): Uint8Array {
  const recovered = recoverWal(walBytes);
  const tail = recovered.records.filter((r) => r.seq > checkpoint.throughSeq);
  let out = new Uint8Array(0);
  for (const record of tail) {
    const frame = encodeFrame(record.payload);
    const next = new Uint8Array(out.length + frame.length);
    next.set(out, 0);
    next.set(frame, out.length);
    out = next;
  }
  return out;
}

export function replay(checkpoint: Checkpoint, tail: WalRecord[]): string {
  const tailText = tail.map((r) => r.payload).join("|");
  if (!checkpoint.snapshot) return tailText;
  if (!tailText) return checkpoint.snapshot;
  return `${checkpoint.snapshot}|${tailText}`;
}

export function encodeTail(records: WalRecord[]): Uint8Array {
  let out = new Uint8Array(0);
  for (const record of records) {
    const frame = encodeFrame(record.payload);
    const next = new Uint8Array(out.length + frame.length);
    next.set(out, 0);
    next.set(frame, out.length);
    out = next;
  }
  return out;
}
