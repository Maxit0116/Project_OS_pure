import { crc32, readU32be } from "./checksum.ts";
import { decodeAll } from "./wal.ts";
import type { WalRecord } from "./types.ts";

export type RecoverResult = {
  records: WalRecord[];
  validBytes: number;
};

export function scanValidPrefix(buf: Uint8Array): number {
  let off = 0;
  while (off + 4 <= buf.length) {
    const len = readU32be(buf, off);
    if (!Number.isFinite(len) || len < 0 || off + 4 + len + 4 > buf.length) {
      break;
    }
    const body = buf.subarray(off + 4, off + 4 + len);
    const crc = readU32be(buf, off + 4 + len);
    if (crc32(body) !== crc) break;
    off += 4 + len + 4;
  }
  return off;
}

/** Recover intact prefix only — torn tails are truncated, not decoded. */
export function recoverWal(buf: Uint8Array): RecoverResult {
  const validBytes = scanValidPrefix(buf);
  const records = decodeAll(buf.subarray(0, validBytes));
  return { records, validBytes };
}
