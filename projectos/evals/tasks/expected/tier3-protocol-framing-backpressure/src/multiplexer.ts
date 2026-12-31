import { createFramer } from "./framer.ts";
import type { FrameHandler, Multiplexer, ParsedFrame } from "./types.ts";

export function createMultiplexer(): Multiplexer {
  const handlers = new Map<number, FrameHandler>();
  let paused = false;
  const pending: ParsedFrame[] = [];

  function deliver(frame: ParsedFrame): void {
    const h = handlers.get(frame.channel);
    if (!h) return;
    if (paused) {
      pending.push(frame);
      return;
    }
    h(frame);
  }

  function flush(): void {
    if (paused) return;
    while (pending.length > 0) {
      const frame = pending.shift()!;
      const h = handlers.get(frame.channel);
      if (h) h(frame);
    }
  }

  const framer = createFramer(deliver);

  return {
    onFrame(channel: number, handler: FrameHandler): void {
      handlers.set(channel, handler);
    },
    ingest(chunk: Uint8Array): void {
      framer.push(chunk);
      flush();
    },
    setPaused(v: boolean): void {
      paused = v;
      if (!paused) flush();
    },
    get paused(): boolean {
      return paused;
    },
  };
}