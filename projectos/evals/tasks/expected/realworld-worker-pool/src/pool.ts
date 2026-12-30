import { createPriorityQueue } from "./queue.ts";
import type { PoolOptions, SubmitOptions } from "./types.ts";

export function createPool(opts: PoolOptions) {
  const concurrency = Math.max(1, opts.concurrency);
  const queue = createPriorityQueue<unknown>();
  let running = 0;
  let drainResolvers: Array<() => void> = [];

  function maybeResolveDrain(): void {
    if (queue.pendingCount() === 0 && running === 0) {
      const rs = drainResolvers;
      drainResolvers = [];
      for (const r of rs) r();
    }
  }

  function pump(): void {
    while (running < concurrency) {
      const item = queue.dequeue();
      if (!item) break;

      if (item.outerSignal?.aborted) {
        item.reject(new DOMException("Aborted", "AbortError"));
        continue;
      }

      running += 1;
      const ac = new AbortController();
      const onAbort = () => ac.abort();
      item.outerSignal?.addEventListener("abort", onAbort, { once: true });

      void (async () => {
        try {
          if (item.outerSignal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          const result = await item.fn(ac.signal);
          item.resolve(result);
        } catch (e) {
          item.reject(e);
        } finally {
          item.outerSignal?.removeEventListener("abort", onAbort);
          running -= 1;
          pump();
          maybeResolveDrain();
        }
      })();
    }
    maybeResolveDrain();
  }

  function submit<T>(
    fn: (signal: AbortSignal) => Promise<T>,
    submitOpts?: SubmitOptions,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const outerSignal = submitOpts?.signal;
      if (outerSignal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }

      const priority = submitOpts?.priority ?? 0;
      const item = queue.enqueue({
        priority,
        fn: fn as (signal: AbortSignal) => Promise<unknown>,
        outerSignal,
        resolve: resolve as (v: unknown) => void,
        reject,
      });

      const onAbortBeforeStart = () => {
        if (queue.remove(item)) {
          reject(new DOMException("Aborted", "AbortError"));
          maybeResolveDrain();
        }
      };
      outerSignal?.addEventListener("abort", onAbortBeforeStart, {
        once: true,
      });

      pump();
    });
  }

  function drain(): Promise<void> {
    if (queue.pendingCount() === 0 && running === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      drainResolvers.push(resolve);
    });
  }

  function size(): { pending: number; running: number } {
    return { pending: queue.pendingCount(), running };
  }

  return { submit, drain, size };
}