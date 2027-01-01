import type { AcquireOptions, KeyedLock, Release } from "./types.ts";

type Waiter = {
  resolve: (release: Release) => void;
  reject: (err: Error) => void;
  timedOut: boolean;
};

export function createKeyedLock(): KeyedLock {
  const held = new Set<string>();
  const queues = new Map<string, Waiter[]>();

  function wait(key: string): { promise: Promise<Release>; waiter: Waiter } {
    let waiter!: Waiter;
    const promise = new Promise<Release>((resolve, reject) => {
      waiter = { resolve, reject, timedOut: false };
      const q = queues.get(key) ?? [];
      q.push(waiter);
      queues.set(key, q);
    });
    return { promise, waiter };
  }

  function removeWaiter(key: string, waiter: Waiter): void {
    const q = queues.get(key);
    if (!q) return;
    const idx = q.indexOf(waiter);
    if (idx >= 0) q.splice(idx, 1);
    if (q.length === 0) queues.delete(key);
  }

  function wakeNext(key: string): void {
    const q = queues.get(key);
    if (!q || q.length === 0) {
      queues.delete(key);
      return;
    }
    // FIFO
    const next = q.shift();
    if (!next) return;
    if (next.timedOut) {
      wakeNext(key);
      return;
    }
    held.add(key);
    next.resolve(() => {
      held.delete(key);
      wakeNext(key);
    });
  }

  return {
    acquire(key: string, options?: AcquireOptions): Promise<Release> {
      if (!held.has(key)) {
        held.add(key);
        return Promise.resolve(() => {
          held.delete(key);
          wakeNext(key);
        });
      }

      const { promise, waiter } = wait(key);
      if (options?.timeoutMs === undefined) return promise;

      const ms = options.timeoutMs;
      return new Promise<Release>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiter.timedOut = true;
          removeWaiter(key, waiter);
          reject(new Error("timeout"));
        }, ms);
        promise.then(
          (release) => {
            clearTimeout(timer);
            if (waiter.timedOut) {
              release();
              return;
            }
            resolve(release);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          },
        );
      });
    },
  };
}
