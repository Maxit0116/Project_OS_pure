import type { SseFrame } from "./types.ts";

export type SseWriter = {
  write: (frame: SseFrame) => boolean;
  end: () => void;
  closed: boolean;
};

/**
 * BUG: ignores AbortSignal / client disconnect — keeps producing frames and
 * never marks the writer closed when the client aborts.
 */
export async function streamTicks(
  writer: SseWriter,
  ticks: number,
  _signal?: AbortSignal,
): Promise<number> {
  let written = 0;
  writer.write({ event: "ready", data: JSON.stringify({ ok: true }) });
  written += 1;
  for (let i = 1; i <= ticks; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    writer.write({ event: "tick", data: JSON.stringify({ n: i }) });
    written += 1;
  }
  writer.write({ event: "done", data: JSON.stringify({ ok: true }) });
  written += 1;
  writer.end();
  return written;
}

export function formatSseFrame(frame: SseFrame): string {
  return `event: ${frame.event}\ndata: ${frame.data}\n\n`;
}
