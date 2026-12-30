import type { HttpClient, RetryClientOptions } from "./types.ts";

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * BUGS:
 * - Ignores Retry-After header (always exponential backoff)
 * - jitter option ignored (never applies full jitter)
 * - Retries maxRetries + 1 times (off-by-one)
 */
export function createRetryClient(opts: RetryClientOptions): HttpClient {
  const sleep = opts.sleep ?? defaultSleep;
  void opts.random;
  void opts.now;

  async function request(
    url: string,
    init?: { method?: string; headers?: Record<string, string> },
  ) {
    let attempt = 0;
    let last = await opts.fetch(url, init);

    while (attempt <= opts.maxRetries && (last.status === 429 || last.status === 503)) {
      const delayMs = opts.baseDelayMs * 2 ** attempt;
      await sleep(delayMs);
      attempt += 1;
      last = await opts.fetch(url, init);
    }

    return last;
  }

  return { request };
}