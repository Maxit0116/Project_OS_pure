import type { ParsedFrame } from "./types.ts";

/**
 * Wire format: u32be length | u8 channel | utf8 body
 */

export function createFramer(onFrame: (frame: ParsedFrame) => void): {
  push(chunk: Uint8Array): void;
} {
  let buf: Uint8Array = new Uint8Array(0);

  function feed(chunk: Uint8Array): void {
    // BUG: replaces buffer instead of appending partial state
    buf = chunk;
    parse();
  }

  function parse(): void {
    let off = 0;
    while (off + 5 <= buf.length) {
      const len =
        (buf[off]! << 24) |
        (buf[off + 1]! << 16) |
        (buf[off + 2]! << 8) |
        buf[off + 3]!;
      const total = 4 + len;
      if (off + total > buf.length) break;
      const channel = buf[off + 4]!;
      const bodyBytes = buf.subarray(off + 5, off + total);
      const body = new TextDecoder().decode(bodyBytes);
      onFrame({ channel, body });
      off += total;
    }
    // BUG: discards remainder bytes
    buf = new Uint8Array(0);
  }

  return { push: feed };
}