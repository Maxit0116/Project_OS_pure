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

  function wakeNext(key: string): void {
    const q = queues.get(key);
    if (!q || q.length === 0) {
      queues.delete(key);
      return;
    }
    // BUG: LIFO wake order
    const next = q.pop();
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
      if (held.has(key)) {
        const { promise, waiter } = wait(key);
        if (options?.timeoutMs !== undefined) {
          const ms = options.timeoutMs;
          // BUG: timeout fires but waiter stays queued and promise never rejects.
          void Promise.race([
            promise,
            new Promise<never>((_, rej) =>
              setTimeout(() => {
                waiter.timedOut = true;
                rej(new Error("timeout"));
              }, ms),
            ),
          ]).catch(() => {});
        }
        return promise;
      }
      held.add(key);
      return Promise.resolve(() => {
        held.delete(key);
        wakeNext(key);
      });
    },
  };
}
