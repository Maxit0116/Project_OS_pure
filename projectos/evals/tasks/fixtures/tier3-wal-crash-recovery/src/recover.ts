import { crc32, readU32be } from "./checksum.ts";
import { decodeAll } from "./wal.ts";
import type { WalRecord } from "./types.ts";

export type RecoverResult = {
  records: WalRecord[];
  /** Byte length of the prefix that is intact. */
  validBytes: number;
};

/**
 * BUG: does not truncate torn tails — returns decodeAll which invents
 * partial records after a crash cut.
 */
export function recoverWal(buf: Uint8Array): RecoverResult {
  const records = decodeAll(buf);
  return { records, validBytes: buf.length };
}

/** Helper used by tests to inspect CRC boundaries. */
export function scanValidPrefix(buf: Uint8Array): number {
  let off = 0;
  while (off + 4 <= buf.length) {
    const len = readU32be(buf, off);
    if (off + 4 + len + 4 > buf.length) break;
    const body = buf.subarray(off + 4, off + 4 + len);
    const crc = readU32be(buf, off + 4 + len);
    if (crc32(body) !== crc) break;
    off += 4 + len + 4;
  }
  return off;
}
