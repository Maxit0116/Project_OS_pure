import { decodeChunk } from "./decoder.ts";
import type { NdjsonHandler } from "./types.ts";

export type NdjsonParser<T> = {
  push(chunk: Uint8Array | string): Promise<void>;
  flush(): Promise<void>;
};

/**
 * BUG: no backpressure (awaits handler but still accepts unbounded push),
 * JSON.parse without trim, ignores partial UTF-8.
 */
export function createNdjsonParser<T = unknown>(
  onValue: NdjsonHandler<T>,
): NdjsonParser<T> {
  let textBuffer = "";
  const decoder = new TextDecoder();

  return {
    async push(chunk) {
      const text = typeof chunk === "string" ? chunk : decoder.decode(chunk);
      const { buffer, lines } = decodeChunk(textBuffer, text);
      textBuffer = buffer;
      for (const line of lines) {
        // BUG: no skip of empty; no trim
        const value = JSON.parse(line) as T;
        await onValue(value);
      }
    },
    async flush() {
      if (textBuffer.trim().length > 0) {
        const value = JSON.parse(textBuffer) as T;
        await onValue(value);
        textBuffer = "";
      }
    },
  };
}
