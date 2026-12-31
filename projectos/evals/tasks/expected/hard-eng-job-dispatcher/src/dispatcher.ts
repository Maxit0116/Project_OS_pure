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
  const drainWaiters: Array<() => void> = [];

  function maybeResolveDrain(): void {
    if (draining && running === 0 && queue.pendingCount() === 0) {
      for (const w of drainWaiters.splice(0)) w();
    }
  }

  function pump(): void {
    while (running < concurrency) {
      const item = queue.dequeue();
      if (!item) break;
      running += 1;
      void (async () => {
        try {
          if (item.signal?.aborted) throw new Error("aborted");
          await bucket.take();
          if (item.signal?.aborted) throw new Error("aborted");
          const result = await new Promise<unknown>((resolve, reject) => {
            let settled = false;
            const onAbort = () => {
              if (!settled) {
                settled = true;
                reject(new Error("aborted"));
              }
            };
            if (item.signal) {
              if (item.signal.aborted) {
                onAbort();
                return;
              }
              item.signal.addEventListener("abort", onAbort, { once: true });
            }
            void item.fn(item.signal ?? new AbortController().signal).then(
              (v) => {
                if (!settled) {
                  settled = true;
                  resolve(v);
                }
              },
              (e) => {
                if (!settled) {
                  settled = true;
                  reject(e);
                }
              },
            );
          });
          if (item.key) idem.complete(item.key, result);
          item.resolve(result);
        } catch (e) {
          if (item.key) idem.fail(item.key, e);
          item.reject(e);
        } finally {
          running -= 1;
          pump();
          maybeResolveDrain();
        }
      })();
    }
  }

  function submit<T>(fn: JobFn<T>, submitOpts?: SubmitOptions): Promise<T> {
    if (draining) return Promise.reject(new Error("draining"));
    const key = submitOpts?.key;
    if (key) {
      const hit = idem.get(key);
      if (hit.kind === "hit") return Promise.resolve(hit.value as T);
      if (hit.kind === "inflight") return idem.wait(key) as Promise<T>;
      idem.begin(key);
    }
    return new Promise<T>((resolve, reject) => {
      if (submitOpts?.signal?.aborted) {
        if (key) idem.fail(key, new Error("aborted"));
        reject(new Error("aborted"));
        return;
      }
      queue.enqueue({
        priority: submitOpts?.priority ?? 0,
        fn: fn as JobFn<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
        ...(submitOpts?.signal ? { signal: submitOpts.signal } : {}),
        ...(key ? { key } : {}),
      });
      pump();
    });
  }

  function drain(): Promise<void> {
    draining = true;
    maybeResolveDrain();
    if (running === 0 && queue.pendingCount() === 0) return Promise.resolve();
    return new Promise((resolve) => drainWaiters.push(resolve));
  }

  return { submit, drain };
}
