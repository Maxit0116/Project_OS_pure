import type { HttpClient, RetryClientOptions } from "./types.ts";

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function header(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

export function createRetryClient(opts: RetryClientOptions): HttpClient {
  const sleep = opts.sleep ?? defaultSleep;
  const random = opts.random ?? Math.random;
  void opts.now;

  async function request(
    url: string,
    init?: { method?: string; headers?: Record<string, string> },
  ) {
    let attempt = 0;
    let last = await opts.fetch(url, init);

    while (attempt < opts.maxRetries && (last.status === 429 || last.status === 503)) {
      let delayMs = opts.baseDelayMs * 2 ** attempt;
      const retryAfter = header(last.headers, "retry-after");
      if (retryAfter !== undefined) {
        const seconds = Number(retryAfter);
        if (!Number.isNaN(seconds)) delayMs = seconds * 1000;
      }
      if (opts.jitter === "full") {
        delayMs = random() * delayMs;
      }
      await sleep(delayMs);
      attempt += 1;
      last = await opts.fetch(url, init);
    }

    return last;
  }

  return { request };
}