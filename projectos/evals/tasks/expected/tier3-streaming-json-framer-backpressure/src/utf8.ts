/**
 * Incremental UTF-8 decoder that tolerates multi-byte characters split across
 * chunk boundaries.
 */
export function createUtf8Decoder(): {
  push(chunk: Uint8Array): string;
  flush(): string;
} {
  const decoder = new TextDecoder("utf-8", { fatal: false });
  return {
    push(chunk) {
      return decoder.decode(chunk, { stream: true });
    },
    flush() {
      return decoder.decode();
    },
  };
}

/** Encode a string to bytes (test helper). */
export function encodeUtf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}
