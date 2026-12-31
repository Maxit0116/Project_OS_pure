import { crc32, readU32be, u32be } from "./checksum.ts";
import type { WalRecord } from "./types.ts";

/**
 * Frame: u32be payloadLen | utf8 payload | u32be crc(payload)
 * BUG: append does not fsync-boundary encode; readers trust partial tails.
 */
export type Wal = {
  append(payload: string): WalRecord;
  bytes(): Uint8Array;
  /** Simulate crash mid-frame by keeping only `keep` bytes. */
  truncateBytes(keep: number): void;
  nextSeq(): number;
};

export function createWal(initial: Uint8Array = new Uint8Array()): Wal {
  let buf = Uint8Array.from(initial);
  let seq = 0;

  return {
    nextSeq: () => seq + 1,
    append(payload: string) {
      seq += 1;
      const body = new TextEncoder().encode(payload);
      const crc = crc32(body);
      const frame = new Uint8Array(4 + body.length + 4);
      frame.set(u32be(body.length), 0);
      frame.set(body, 4);
      frame.set(u32be(crc), 4 + body.length);
      const next = new Uint8Array(buf.length + frame.length);
      next.set(buf, 0);
      next.set(frame, buf.length);
      buf = next;
      return { seq, payload };
    },
    bytes: () => Uint8Array.from(buf),
    truncateBytes(keep: number) {
      buf = buf.subarray(0, Math.max(0, keep));
    },
  };
}

export function frameSize(payload: string): number {
  return 4 + new TextEncoder().encode(payload).length + 4;
}

/** Decode without recovery — BUG: does not drop torn tails. */
export function decodeAll(buf: Uint8Array): WalRecord[] {
  const out: WalRecord[] = [];
  let off = 0;
  let seq = 0;
  while (off + 4 <= buf.length) {
    const len = readU32be(buf, off);
    if (off + 4 + len + 4 > buf.length) {
      // BUG: synthesizes a partial record from remaining bytes
      const partial = buf.subarray(off + 4);
      seq += 1;
      out.push({
        seq,
        payload: new TextDecoder().decode(partial),
      });
      break;
    }
    const body = buf.subarray(off + 4, off + 4 + len);
    const crc = readU32be(buf, off + 4 + len);
    if (crc32(body) !== crc) {
      // BUG: skips CRC failure but keeps scanning mid-frame (desync)
      off += 1;
      continue;
    }
    seq += 1;
    out.push({ seq, payload: new TextDecoder().decode(body) });
    off += 4 + len + 4;
  }
  return out;
}
