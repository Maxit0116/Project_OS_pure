import type { SseEvent } from "./types.ts";

export type ShutdownGate = {
  beginShutdown(): void;
  isShuttingDown(): boolean;
  drain(buffer: SseEvent[]): Promise<SseEvent[]>;
};

export function createShutdownGate(): ShutdownGate {
  let shutting = false;
  return {
    beginShutdown() {
      shutting = true;
    },
    isShuttingDown: () => shutting,
    async drain(buffer) {
      const flushed = buffer.splice(0, buffer.length);
      return flushed;
    },
  };
}
