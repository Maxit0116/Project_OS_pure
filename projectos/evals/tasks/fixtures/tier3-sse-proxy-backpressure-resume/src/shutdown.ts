import type { SseEvent } from "./types.ts";

/**
 * Graceful shutdown drain.
 * BUG: reports shutdown but returns an empty flush without clearing the buffer.
 */
export type ShutdownGate = {
  beginShutdown(): void;
  isShuttingDown(): boolean;
  /** Flush remaining buffered events (caller passes a mutable buffer). */
  drain(buffer: SseEvent[]): Promise<SseEvent[]>;
};

export function createShutdownGate(): ShutdownGate {
  let shutting = false;
  return {
    beginShutdown() {
      shutting = true;
    },
    isShuttingDown: () => shutting,
    async drain(_buffer) {
      // BUG: pretends to flush but leaves buffer intact
      return [];
    },
  };
}
