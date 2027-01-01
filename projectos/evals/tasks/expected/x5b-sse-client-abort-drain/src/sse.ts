import type { SseFrame } from "./types.ts";

export type SseWriter = {
  write: (frame: SseFrame) => boolean;
  end: () => void;
  closed: boolean;
};

export async function streamTicks(
  writer: SseWriter,
  ticks: number,
  signal?: AbortSignal,
): Promise<number> {
  let written = 0;
  const aborted = (): boolean => Boolean(signal?.aborted) || writer.closed;

  if (aborted()) {
    writer.end();
    return written;
  }
  if (!writer.write({ event: "ready", data: JSON.stringify({ ok: true }) })) {
    writer.end();
    return written;
  }
  written += 1;

  for (let i = 1; i <= ticks; i += 1) {
    if (aborted()) {
      writer.end();
      return written;
    }
    await new Promise((r) => setTimeout(r, 5));
    if (aborted()) {
      writer.end();
      return written;
    }
    if (!writer.write({ event: "tick", data: JSON.stringify({ n: i }) })) {
      writer.end();
      return written;
    }
    written += 1;
  }

  if (!aborted()) {
    writer.write({ event: "done", data: JSON.stringify({ ok: true }) });
    written += 1;
  }
  writer.end();
  return written;
}

export function formatSseFrame(frame: SseFrame): string {
  return `event: ${frame.event}\ndata: ${frame.data}\n\n`;
}
