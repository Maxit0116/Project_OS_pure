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

/**
 * Minimal HTTP-ish server state for SSE + drain tests (no real sockets).
 */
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

  /**
   * BUG: does not wire client abort into the SSE producer, and drain()
   * resolves immediately even while in-flight work remains.
   */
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
        res.end();
      },
    };
    try {
      await streamTicks(writer, ticks, clientSignal);
      this.#completed += 1;
    } finally {
      this.#inFlight -= 1;
    }
  }

  async drain(timeoutMs = 1_000): Promise<DrainStats> {
    this.#draining = true;
    // BUG: returns immediately without waiting for in-flight.
    void timeoutMs;
    void this.#draining;
    return this.stats();
  }

  noteAbort(): void {
    this.#aborted += 1;
  }
}
