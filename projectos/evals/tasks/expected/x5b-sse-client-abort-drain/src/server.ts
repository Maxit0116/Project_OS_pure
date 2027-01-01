import { formatSseFrame, streamTicks, type SseWriter } from "./sse.ts";
import type { DrainStats } from "./types.ts";

export type FakeResponse = {
  chunks: string[];
  ended: boolean;
  write(chunk: string): boolean;
  end(): void;
};

export function createFakeResponse(): FakeResponse {
  const chunks: string[] = [];
  return {
    chunks,
    ended: false,
    write(chunk: string) {
      if (this.ended) return false;
      chunks.push(chunk);
      return true;
    },
    end() {
      this.ended = true;
    },
  };
}

export class MiniSseServer {
  #inFlight = 0;
  #aborted = 0;
  #completed = 0;
  #draining = false;

  stats(): DrainStats {
    return {
      inFlight: this.#inFlight,
      aborted: this.#aborted,
      completed: this.#completed,
    };
  }

  async handleSse(
    res: FakeResponse,
    ticks: number,
    clientSignal?: AbortSignal,
  ): Promise<void> {
    this.#inFlight += 1;
    const writer: SseWriter = {
      closed: false,
      write: (frame) => {
        if (writer.closed || res.ended) return false;
        return res.write(formatSseFrame(frame));
      },
      end: () => {
        writer.closed = true;
        if (!res.ended) res.end();
      },
    };
    const onAbort = (): void => {
      writer.closed = true;
      if (!res.ended) res.end();
    };
    clientSignal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (clientSignal?.aborted) {
        onAbort();
        return;
      }
      await streamTicks(writer, ticks, clientSignal);
      if (!clientSignal?.aborted) this.#completed += 1;
    } finally {
      clientSignal?.removeEventListener("abort", onAbort);
      this.#inFlight -= 1;
    }
  }

  async drain(timeoutMs = 1_000): Promise<DrainStats> {
    this.#draining = true;
    const started = Date.now();
    while (this.#inFlight > 0 && Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 5));
    }
    void this.#draining;
    return this.stats();
  }

  noteAbort(): void {
    this.#aborted += 1;
  }
}
