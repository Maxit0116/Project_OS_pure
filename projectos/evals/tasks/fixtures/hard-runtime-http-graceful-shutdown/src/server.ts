import type { DrainStats, FakeRequest, FakeResponse } from "./types.ts";

export function createFakeResponse(): FakeResponse {
  return {
    ended: false,
    status: 200,
    body: "",
    writeHead(status: number) {
      if (!this.ended) this.status = status;
    },
    end(body = "") {
      if (this.ended) return;
      this.body = body;
      this.ended = true;
    },
  };
}

/**
 * BUG: close() flips accepting=false but does not wait for in-flight work;
 * request abort is ignored; drain() resolves immediately.
 */
export class MiniHttpServer {
  #inFlight = 0;
  #completed = 0;
  #aborted = 0;
  #accepting = true;

  stats(): DrainStats {
    return {
      inFlight: this.#inFlight,
      completed: this.#completed,
      aborted: this.#aborted,
      accepting: this.#accepting,
    };
  }

  async handle(req: FakeRequest, res: FakeResponse, workMs = 30): Promise<void> {
    if (!this.#accepting) {
      res.writeHead(503);
      res.end("closed");
      return;
    }
    this.#inFlight += 1;
    try {
      // BUG: ignore client abort signal
      void req.signal;
      await new Promise((r) => setTimeout(r, workMs));
      res.writeHead(200);
      res.end(`ok:${req.id}`);
      this.#completed += 1;
    } finally {
      this.#inFlight -= 1;
    }
  }

  close(): void {
    this.#accepting = false;
  }

  async drain(timeoutMs = 1_000): Promise<DrainStats> {
    // BUG: returns immediately without waiting for in-flight.
    void timeoutMs;
    return this.stats();
  }

  noteAbort(): void {
    this.#aborted += 1;
  }
}
