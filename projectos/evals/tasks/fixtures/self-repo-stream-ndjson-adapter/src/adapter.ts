import { createNdjsonParser } from "./parser.ts";
import type { AdapterEvent } from "./types.ts";

export type NdjsonAdapter = {
  push(chunk: Uint8Array | string): Promise<void>;
  flush(): Promise<void>;
};

export function createNdjsonAdapter(
  onEvent: (ev: AdapterEvent) => void | Promise<void>,
): NdjsonAdapter {
  const parser = createNdjsonParser(async (line) => {
    const value = JSON.parse(line) as unknown;
    await onEvent({ type: "record", value });
  });
  return {
    push(chunk) {
      return parser.push(chunk);
    },
    flush() {
      return parser.flush();
    },
  };
}
