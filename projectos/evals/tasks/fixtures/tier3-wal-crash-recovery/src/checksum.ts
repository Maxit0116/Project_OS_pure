/**
 * CRC32-ish checksum for WAL frames.
 * BUG: truncates to 16-bit and ignores high bytes — torn/corrupt frames
 * often verify as "ok".
 */
export function crc32(data: Uint8Array): number {
  let c = 0xffff;
  for (let i = 0; i < data.length; i += 1) {
    c ^= data[i]!;
    for (let b = 0; b < 8; b += 1) {
      c = c & 1 ? (c >>> 1) ^ 0x8408 : c >>> 1;
    }
  }
  // BUG: mask to 16 bits
  return c & 0xffff;
}

export function u32be(n: number): Uint8Array {
  return Uint8Array.of(
    (n >>> 24) & 0xff,
    (n >>> 16) & 0xff,
    (n >>> 8) & 0xff,
    n & 0xff,
  );
}

export function readU32be(buf: Uint8Array, off: number): number {
  return (
    ((buf[off]! << 24) |
      (buf[off + 1]! << 16) |
      (buf[off + 2]! << 8) |
      buf[off + 3]!) >>>
    0
  );
}
