import type { FetchFn } from "./types.ts";
import {
  clearInflight,
  getInflight,
  setInflight,
} from "./inflight.ts";

export type DedupingClientOptions = {
  fetch: FetchFn;
};

export function createDedupingClient(opts: DedupingClientOptions) {
  const fetch = opts.fetch;
  const controllers = new Map<string, AbortController>();

  async function get(url: string, init?: { signal?: AbortSignal }): Promise<string> {
    const existing = getInflight(url);
    if (existing) {
      if (init?.signal?.aborted) {
        throw new Error("aborted");
      }
      if (init?.signal) {
        return await new Promise<string>((resolve, reject) => {
          const onAbort = () => reject(new Error("aborted"));
          init.signal!.addEventListener("abort", onAbort, { once: true });
          existing.then(
            (v) => {
              init.signal!.removeEventListener("abort", onAbort);
              resolve(v);
            },
            (e) => {
              init.signal!.removeEventListener("abort", onAbort);
              reject(e);
            },
          );
        });
      }
      return existing;
    }

    const upstream = new AbortController();
    controllers.set(url, upstream);
    if (init?.signal) {
      if (init.signal.aborted) {
        upstream.abort();
      } else {
        init.signal.addEventListener("abort", () => upstream.abort(), { once: true });
      }
    }

    const promise = fetch(url, { signal: upstream.signal }).finally(() => {
      clearInflight(url);
      controllers.delete(url);
    });
    setInflight(url, promise);
    try {
      return await promise;
    } catch (err) {
      if (init?.signal?.aborted || upstream.signal.aborted) {
        throw new Error("aborted");
      }
      throw err;
    }
  }

  return { get };
}
