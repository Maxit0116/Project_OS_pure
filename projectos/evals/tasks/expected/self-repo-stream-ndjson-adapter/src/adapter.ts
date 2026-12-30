import { createNdjsonParser } from "./parser.ts";
import { decodeChunk } from "./decoder.ts";
import type { AdapterEvent } from "./types.ts";

export type NdjsonAdapter = {
  push(chunk: Uint8Array | string): Promise<void>;
  flush(): Promise<void>;
};

export function createNdjsonAdapter(
  onEvent: (ev: AdapterEvent) => void | Promise<void>,
): NdjsonAdapter {
  let hadPartial = false;
  const parser = createNdjsonParser(async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const value = JSON.parse(trimmed) as unknown;
      await onEvent({ type: "record", value });
    } catch (e) {
      const message = e instanceof Error ? e.message : "parse error";
      await onEvent({ type: "error", message });
    }
  });

  return {
    async push(chunk) {
      if (typeof chunk !== "string" && chunk.byteLength > 0) {
        hadPartial = true;
        await onEvent({ type: "partial" });
      } else if (typeof chunk === "string" && !chunk.includes("\n")) {
        hadPartial = true;
        await onEvent({ type: "partial" });
      }
      await parser.push(chunk);
    },
    flush() {
      return parser.flush();
    },
  };
}
