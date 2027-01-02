import { createBackpressure } from "./backpressure.ts";
import { indexAfterCursor, parseLastEventId } from "./cursor.ts";
import { createShutdownGate } from "./shutdown.ts";
import type { ProxyOptions, SseEvent } from "./types.ts";

export type SseProxy = {
  push(event: SseEvent): void;
  pull(): SseEvent | undefined;
  resumeFrom(lastEventIdHeader: string | null | undefined): void;
  buffered(): readonly SseEvent[];
  upstreamPaused(): boolean;
  beginShutdown(): void;
  drain(): Promise<SseEvent[]>;
  isShuttingDown(): boolean;
};

export function createSseProxy(
  history: readonly SseEvent[],
  options: ProxyOptions,
): SseProxy {
  const bp = createBackpressure(options);
  const gate = createShutdownGate();
  const buffer: SseEvent[] = [];
  const ids = history.map((e) => e.id);

  for (const ev of history) {
    buffer.push(ev);
    bp.enqueue();
  }

  return {
    push(event) {
      if (gate.isShuttingDown()) return;
      buffer.push(event);
      bp.enqueue();
      if (bp.shouldPause()) {
        /* upstream would pause */
      }
    },
    pull() {
      if (gate.isShuttingDown()) {
        // During shutdown consumers must go through drain().
        return undefined;
      }
      if (bp.paused() && !bp.shouldResume()) {
        // BUG: refuses to drain while marked paused
        if (bp.size() > 0) return undefined;
      }
      const next = buffer.shift();
      if (next) {
        bp.dequeue();
        if (bp.shouldResume()) {
          /* upstream resume */
        }
      }
      return next;
    },
    resumeFrom(header) {
      const last = parseLastEventId(header);
      const cursor = indexAfterCursor(ids, last);
      buffer.length = 0;
      // reset backpressure accounting roughly
      while (bp.size() > 0) bp.dequeue();
      for (let i = cursor; i < history.length; i += 1) {
        const ev = history[i];
        if (!ev) continue;
        buffer.push(ev);
        bp.enqueue();
      }
    },
    buffered: () => [...buffer],
    upstreamPaused: () => bp.paused(),
    beginShutdown: () => gate.beginShutdown(),
    drain: () => gate.drain(buffer),
    isShuttingDown: () => gate.isShuttingDown(),
  };
}

export function encodeSse(event: SseEvent): string {
  const lines = [`id: ${event.id}`];
  if (event.event) lines.push(`event: ${event.event}`);
  for (const line of event.data.split("\n")) {
    lines.push(`data: ${line}`);
  }
  return `${lines.join("\n")}\n\n`;
}
