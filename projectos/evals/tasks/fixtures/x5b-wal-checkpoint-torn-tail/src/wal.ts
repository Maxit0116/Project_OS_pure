import { crc32, readU32be, writeU32be } from "./checksum.ts";
import type { WalRecord } from "./types.ts";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function frameSize(payload: string): number {
  return 4 + textEncoder.encode(payload).length + 4;
}

export function encodeFrame(payload: string): Uint8Array {
  const body = textEncoder.encode(payload);
  const out = new Uint8Array(4 + body.length + 4);
  writeU32be(out, 0, body.length);
  out.set(body, 4);
  writeU32be(out, 4 + body.length, crc32(body));
  return out;
}

/**
 * BUG: invents partial payload records when the final frame is torn.
 */
export function decodeAll(buf: Uint8Array): WalRecord[] {
  const records: WalRecord[] = [];
  let off = 0;
  let seq = 1;
  while (off + 4 <= buf.length) {
    const len = readU32be(buf, off);
    if (off + 4 + len > buf.length) {
      // BUG: emit a torn partial payload instead of stopping.
      const partial = buf.subarray(off + 4);
      records.push({
        seq,
        payload: textDecoder.decode(partial),
      });
      break;
    }
    const body = buf.subarray(off + 4, off + 4 + len);
    const hasCrc = off + 4 + len + 4 <= buf.length;
    if (!hasCrc) {
      records.push({ seq, payload: textDecoder.decode(body) });
      break;
    }
    const crc = readU32be(buf, off + 4 + len);
    if (crc32(body) !== crc) break;
    records.push({ seq, payload: textDecoder.decode(body) });
    seq += 1;
    off += 4 + len + 4;
  }
  return records;
}

export function createWal() {
  let bytes = new Uint8Array(0);
  let seq = 0;
  return {
    append(payload: string) {
      seq += 1;
      const frame = encodeFrame(payload);
      const next = new Uint8Array(bytes.length + frame.length);
      next.set(bytes, 0);
      next.set(frame, bytes.length);
      bytes = next;
      return seq;
    },
    bytes: () => bytes,
    truncateBytes(n: number) {
      bytes = bytes.subarray(0, n);
    },
  };
}
