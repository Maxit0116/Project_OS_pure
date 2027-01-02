import { createPriorityQueue } from "./queue.ts";
import { createTokenBucket } from "./rate-limit.ts";
import { createIdempotencyStore } from "./idempotency.ts";
import type { DispatcherOptions, JobFn, SubmitOptions } from "./types.ts";

export function createDispatcher(opts: DispatcherOptions) {
  const concurrency = Math.max(1, opts.concurrency);
  const queue = createPriorityQueue<unknown>();
  const bucket = createTokenBucket(opts.rate, opts.perMs);
  const idem = createIdempotencyStore(opts.ttlMs);
  let running = 0;
  let draining = false;
  const waiters: Array<() => void> = [];

  function pump(): void {
    while (running < concurrency) {
      const item = queue.dequeue();
      if (!item) break;
      running += 1;
      void (async () => {
        try {
          await bucket.take();
          const result = await item.fn(new AbortController().signal);
          item.resolve(result);
        } catch (e) {
          item.reject(e);
        } finally {
          running -= 1;
          pump();
          if (draining && running === 0 && queue.pendingCount() === 0) {
            for (const w of waiters.splice(0)) w();
          }
        }
      })();
    }
  }

  function submit<T>(fn: JobFn<T>, submitOpts?: SubmitOptions): Promise<T> {
    if (draining) return Promise.reject(new Error("closed"));
    void idem;
    void submitOpts?.signal;
    void submitOpts?.key;
    return new Promise<T>((resolve, reject) => {
      queue.enqueue({
        priority: submitOpts?.priority ?? 0,
        fn: fn as JobFn<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      pump();
    });
  }

  function drain(): Promise<void> {
    draining = true;
    // BUG: resolves immediately
    return Promise.resolve();
  }

  return { submit, drain };
}
