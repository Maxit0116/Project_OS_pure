import type { AcquireOptions, KeyedLock, Release } from "./types.ts";

type Waiter = {
  resolve: (release: Release) => void;
  reject: (err: Error) => void;
  alive: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

/**
 * Non-reentrant keyed mutex with FIFO waiters and timeout/abort cleanup.
 * Nested same-key acquires from the pool layer are coalesced in `pool.ts`.
 */
export function createKeyedLock(): KeyedLock {
  const held = new Set<string>();
  const queues = new Map<string, Waiter[]>();

  function wakeNext(key: string): void {
    const q = queues.get(key);
    if (!q || q.length === 0) {
      queues.delete(key);
      return;
    }
    while (q.length > 0) {
      const next = q.shift();
      if (!next || !next.alive) continue;
      if (next.timer !== undefined) clearTimeout(next.timer);
      held.add(key);
      next.resolve(() => {
        held.delete(key);
        wakeNext(key);
      });
      return;
    }
    queues.delete(key);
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

      return new Promise<Release>((resolve, reject) => {
        const waiter: Waiter = {
          alive: true,
          resolve,
          reject,
        };
        const q = queues.get(key) ?? [];
        q.push(waiter);
        queues.set(key, q);

        if (options?.timeoutMs !== undefined) {
          waiter.timer = setTimeout(() => {
            if (!waiter.alive) return;
            waiter.alive = false;
            const list = queues.get(key);
            if (list) {
              const idx = list.indexOf(waiter);
              if (idx >= 0) list.splice(idx, 1);
              if (list.length === 0) queues.delete(key);
            }
            reject(new Error("timeout"));
          }, options.timeoutMs);
        }

        options?.signal?.addEventListener(
          "abort",
          () => {
            if (!waiter.alive) return;
            waiter.alive = false;
            const list = queues.get(key);
            if (list) {
              const idx = list.indexOf(waiter);
              if (idx >= 0) list.splice(idx, 1);
              if (list.length === 0) queues.delete(key);
            }
            if (waiter.timer !== undefined) clearTimeout(waiter.timer);
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });
    },
  };
}
