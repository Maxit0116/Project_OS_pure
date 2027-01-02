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
    let aborted = false;
    const onAbort = (): void => {
      aborted = true;
      if (!res.ended) {
        res.writeHead(499);
        res.end("aborted");
      }
    };
    req.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (req.signal?.aborted) {
        onAbort();
        return;
      }
      const started = Date.now();
      while (Date.now() - started < workMs) {
        if (aborted || req.signal?.aborted) {
          onAbort();
          return;
        }
        await new Promise((r) => setTimeout(r, 5));
      }
      if (aborted || req.signal?.aborted) {
        onAbort();
        return;
      }
      res.writeHead(200);
      res.end(`ok:${req.id}`);
      this.#completed += 1;
    } finally {
      req.signal?.removeEventListener("abort", onAbort);
      this.#inFlight -= 1;
    }
  }

  close(): void {
    this.#accepting = false;
  }

  async drain(timeoutMs = 1_000): Promise<DrainStats> {
    const started = Date.now();
    while (this.#inFlight > 0 && Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 5));
    }
    return this.stats();
  }

  noteAbort(): void {
    this.#aborted += 1;
  }
}
