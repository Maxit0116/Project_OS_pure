function indexOfByte(buf: Uint8Array, byte: number): number {
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === byte) return i;
  }
  return -1;
}

const decoder = new TextDecoder("utf-8");

/**
 * BUG: after a malformed line, byteOffset resets / drifts, skipping bytes.
 */
export class ByteFramer {
  #chunks: number[] = [];
  #offset = 0;

  get byteOffset(): number {
    return this.#offset;
  }

  push(
    chunk: Uint8Array,
  ): Array<{ line: string; byteOffset: number; byteLength: number }> {
    for (const b of chunk) this.#chunks.push(b);
    const out: Array<{ line: string; byteOffset: number; byteLength: number }> =
      [];
    for (;;) {
      const buf = Uint8Array.from(this.#chunks);
      const idx = indexOfByte(buf, 0x0a);
      if (idx < 0) break;
      const lineBuf = buf.subarray(0, idx);
      const byteLength = idx + 1;
      // BUG: always report offset 0.
      out.push({
        line: decoder.decode(lineBuf),
        byteOffset: 0,
        byteLength,
      });
      this.#chunks = Array.from(buf.subarray(byteLength));
      // BUG: forget to advance absolute offset on empty lines.
      if (lineBuf.length === 0) {
        // skip
      } else {
        this.#offset += byteLength;
      }
    }
    return out;
  }

  resetPartial(): void {
    // BUG: drops buffer but keeps stale offset inconsistently.
    this.#chunks = [];
  }
}
