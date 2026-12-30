import { decodeChunk } from "./decoder.ts";
import type { NdjsonHandler } from "./types.ts";

export type NdjsonParser = {
  push(chunk: Uint8Array | string): Promise<void>;
  flush(): Promise<void>;
};

export function createNdjsonParser<T = unknown>(
  onLine: (line: string) => Promise<void>,
): NdjsonParser {
  let textBuffer = "";
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let chain: Promise<void> = Promise.resolve();

  function enqueue(work: () => Promise<void>): Promise<void> {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  return {
    push(chunk) {
      return enqueue(async () => {
        const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
        const { buffer, lines } = decodeChunk(textBuffer, text);
        textBuffer = buffer;
        for (const line of lines) await onLine(line);
      });
    },
    flush() {
      return enqueue(async () => {
        textBuffer += decoder.decode();
        const trimmed = textBuffer.trim();
        textBuffer = "";
        if (trimmed) await onLine(trimmed);
      });
    },
  };
}
