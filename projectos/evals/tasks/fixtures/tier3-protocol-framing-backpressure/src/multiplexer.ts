import { createFramer } from "./framer.ts";
import type { FrameHandler, Multiplexer } from "./types.ts";

export function createMultiplexer(): Multiplexer {
  const handlers = new Map<number, FrameHandler>();
  let paused = false;

  const framer = createFramer((frame) => {
    if (paused) return;
    const h = handlers.get(frame.channel);
  // BUG: malformed / missing handler aborts dispatch for stream — throws
    if (!h) throw new Error(`no handler for channel ${frame.channel}`);
    h(frame);
  });

  return {
    onFrame(channel: number, handler: FrameHandler): void {
      handlers.set(channel, handler);
    },
    ingest(chunk: Uint8Array): void {
      // BUG: ignores paused — always feeds framer
      framer.push(chunk);
    },
    setPaused(v: boolean): void {
      paused = v;
    },
    get paused(): boolean {
      return paused;
    },
  };
}