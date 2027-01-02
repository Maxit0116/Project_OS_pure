import type { ParsedFrame } from "./types.ts";

/**
 * Wire format: u32be length | u8 channel | utf8 body
 * (`length` = 1 + body.byteLength, covering channel + body).
 */

export function createFramer(onFrame: (frame: ParsedFrame) => void): {
  push(chunk: Uint8Array): void;
} {
  let buf = new Uint8Array(0);

  function append(chunk: Uint8Array): void {
    if (chunk.length === 0) {
      parse();
      return;
    }
    const next = new Uint8Array(buf.length + chunk.length);
    next.set(buf, 0);
    next.set(chunk, buf.length);
    buf = next;
    parse();
  }

  function parse(): void {
    let off = 0;
    while (off + 4 <= buf.length) {
      const len =
        ((buf[off]! << 24) |
          (buf[off + 1]! << 16) |
          (buf[off + 2]! << 8) |
          buf[off + 3]!) >>>
        0;
      // Reject clearly impossible lengths — slide one byte and keep scanning
      // so a malformed frame does not poison subsequent valid ones.
      if (len < 1 || len > 1_000_000) {
        off += 1;
        continue;
      }
      const total = 4 + len;
      if (off + total > buf.length) {
        // Incomplete but plausible — wait for more bytes.
        break;
      }
      const channel = buf[off + 4]!;
      const bodyBytes = buf.subarray(off + 5, off + total);
      let body: string;
      try {
        body = new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes);
      } catch {
        off += 1;
        continue;
      }
      onFrame({ channel, body });
      off += total;
    }
    buf = buf.subarray(off);
  }

  return { push: append };
}
