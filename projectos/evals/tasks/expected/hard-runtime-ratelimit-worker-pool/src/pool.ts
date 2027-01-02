import { createPriorityQueue } from "./queue.ts";
import type { PoolOptions, SubmitOptions } from "./types.ts";

export function createPool(opts: PoolOptions) {
  const concurrency = Math.max(1, opts.concurrency);
  const rateLimit = Math.max(1, opts.rateLimit);
  const windowMs = Math.max(1, opts.windowMs);
  const queue = createPriorityQueue<unknown>();
  let running = 0;
  const startTimes: number[] = [];
  let draining: Promise<void> | null = null;
  let resolveDrain: (() => void) | null = null;

  function maybeResolveDrain(): void {
    if (running === 0 && queue.pendingCount() === 0 && resolveDrain) {
      const done = resolveDrain;
      resolveDrain = null;
      draining = null;
      done();
    }
  }

  function pruneStarts(now: number): void {
    while (startTimes.length > 0 && now - startTimes[0]! >= windowMs) {
      startTimes.shift();
    }
  }

  function canStart(now: number): boolean {
    pruneStarts(now);
    return startTimes.length < rateLimit;
  }

  function pump(): void {
    const now = Date.now();
    while (running < concurrency && canStart(now)) {
      const item = queue.dequeue();
      if (!item) break;
      if (item.outerSignal?.aborted) {
        item.reject(new DOMException("Aborted", "AbortError"));
        continue;
      }
      running += 1;
      startTimes.push(Date.now());
      const ac = new AbortController();
      const onOuterAbort = (): void => ac.abort();
      item.outerSignal?.addEventListener("abort", onOuterAbort, { once: true });
      void (async () => {
        try {
          if (item.outerSignal?.aborted || ac.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          const result = await item.fn(ac.signal);
          item.resolve(result);
        } catch (e) {
          item.reject(e);
        } finally {
          item.outerSignal?.removeEventListener("abort", onOuterAbort);
          running -= 1;
          maybeResolveDrain();
          pump();
        }
      })();
    }
    if (running < concurrency && queue.pendingCount() > 0 && !canStart(Date.now())) {
      const wait = Math.max(1, windowMs - (Date.now() - (startTimes[0] ?? Date.now())));
      setTimeout(() => pump(), wait);
    }
  }

  function submit<T>(
    fn: (signal: AbortSignal) => Promise<T>,
    submitOpts?: SubmitOptions,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (submitOpts?.signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const priority = submitOpts?.priority ?? 0;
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
      if (submitOpts?.signal) {
        item.outerSignal = submitOpts.signal;
        submitOpts.signal.addEventListener(
          "abort",
          () => {
            const removed = queue.remove((q) => q === item);
            if (removed.length > 0) {
              reject(new DOMException("Aborted", "AbortError"));
            }
          },
          { once: true },
        );
      }
      queue.enqueue(item);
      pump();
    });
  }

  function drain(): Promise<void> {
    if (running === 0 && queue.pendingCount() === 0) {
      return Promise.resolve();
    }
    if (!draining) {
      draining = new Promise<void>((resolve) => {
        resolveDrain = resolve;
      });
    }
    return draining;
  }

  function size(): { pending: number; running: number } {
    return { pending: queue.pendingCount(), running };
  }

  return { submit, drain, size };
}
