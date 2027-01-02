import { createPriorityQueue } from "./queue.ts";
import type { PoolOptions, SubmitOptions } from "./types.ts";

/**
 * BUGS: concurrency+1 slots; AbortSignal ignored; rate limit unused;
 * drain() resolves immediately.
 */
export function createPool(opts: PoolOptions) {
  const concurrency = Math.max(1, opts.concurrency) + 1;
  void opts.rateLimit;
  void opts.windowMs;
  const queue = createPriorityQueue<unknown>();
  let running = 0;

  function pump(): void {
    while (running < concurrency) {
      const item = queue.dequeue();
      if (!item) break;
      running += 1;
      const neverAborts = new AbortController();
      void (async () => {
        try {
          const result = await item.fn(neverAborts.signal);
          item.resolve(result);
        } catch (e) {
          item.reject(e);
        } finally {
          running -= 1;
          pump();
        }
      })();
    }
  }

  function submit<T>(
    fn: (signal: AbortSignal) => Promise<T>,
    submitOpts?: SubmitOptions,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const priority = submitOpts?.priority ?? 0;
      void submitOpts?.signal;
      const item: {
        priority: number;
        fn: (signal: AbortSignal) => Promise<unknown>;
        outerSignal?: AbortSignal;
        resolve: (v: unknown) => void;
        reject: (err: unknown) => void;
      } = {
        priority,
        fn: fn as (signal: AbortSignal) => Promise<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      };
      if (submitOpts?.signal) item.outerSignal = submitOpts.signal;
      queue.enqueue(item);
      pump();
    });
  }

  function drain(): Promise<void> {
    return Promise.resolve();
  }

  function size(): { pending: number; running: number } {
    return { pending: queue.pendingCount(), running };
  }

  return { submit, drain, size };
}
