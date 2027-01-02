function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function indexOfByte(buf: Uint8Array, byte: number): number {
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === byte) return i;
  }
  return -1;
}

const decoder = new TextDecoder("utf-8");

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
      out.push({
        line: decoder.decode(lineBuf),
        byteOffset: this.#offset,
        byteLength,
      });
      this.#chunks = Array.from(buf.subarray(byteLength));
      this.#offset += byteLength;
    }
    return out;
  }

  resetPartial(): void {
    this.#offset += this.#chunks.length;
    this.#chunks = [];
  }
}
