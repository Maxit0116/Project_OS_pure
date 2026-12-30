import type { Clock, FetchFn } from "./types.ts";
import {
  clearInflight,
  getInflight,
  setInflight,
} from "./inflight.ts";

export type DedupingClientOptions = {
  fetch: FetchFn;
  clock?: Clock;
};

/**
 * Deduplicates identical GETs. BUGS:
 * 1) Does not abort the shared upstream when all waiters abort.
 * 2) Does not clear inflight on settle → subsequent calls reuse settled promise.
 * 3) Race: two overlapping keys can both start fetches.
 */
export function createDedupingClient(opts: DedupingClientOptions) {
  const fetch = opts.fetch;

  async function get(url: string, init?: { signal?: AbortSignal }): Promise<string> {
    const existing = getInflight(url);
    if (existing) {
      // BUG: ignores caller signal — aborted waiters still hold the shared promise.
      return existing;
    }

    const upstream = fetch(url, { signal: init?.signal });
    setInflight(url, upstream);
    try {
      return await upstream;
    } finally {
      // BUG: clearInflight is a no-op in the broken fixture.
      clearInflight(url);
    }
  }

  return { get };
}
