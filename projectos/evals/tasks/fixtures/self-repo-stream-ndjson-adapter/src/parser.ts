import type { NdjsonHandler } from "./types.ts";

export type NdjsonParser = {
  push(chunk: Uint8Array | string): Promise<void>;
  flush(): Promise<void>;
};

export function createNdjsonParser<T = unknown>(
  onLine: (line: string) => Promise<void>,
): NdjsonParser {
  return {
    async push(chunk) {
      const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk as Uint8Array);
      for (const line of text.split("\n")) await onLine(line);
    },
    async flush() {},
  };
}
