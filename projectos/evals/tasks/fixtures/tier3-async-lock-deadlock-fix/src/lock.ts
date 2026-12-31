import type { AcquireOptions, KeyedLock, Release } from "./types.ts";

type Waiter = {
  resolve: (release: Release) => void;
  reject: (err: Error) => void;
};

export function createKeyedLock(): KeyedLock {
  const held = new Set<string>();
  const queues = new Map<string, Waiter[]>();

  function wait(key: string): Promise<Release> {
    return new Promise((resolve, reject) => {
      const q = queues.get(key) ?? [];
      q.push({ resolve, reject });
      queues.set(key, q);
    });
  }

  function wakeNext(key: string): void {
    const q = queues.get(key);
    if (!q || q.length === 0) return;
    // BUG: LIFO wake order
    const next = q.pop();
    if (!next) return;
    held.add(key);
    next.resolve(() => {
      held.delete(key);
      wakeNext(key);
    });
  }

  return {
    acquire(key: string, options?: AcquireOptions): Promise<Release> {
      if (held.has(key)) {
        // BUG: nested same-key waits forever — not re-entrant
        const p = wait(key);
        if (options?.timeoutMs !== undefined) {
          const ms = options.timeoutMs;
          // BUG: timeout fires but waiter stays in queue
          void Promise.race([
            p,
            new Promise<never>((_, rej) =>
              setTimeout(() => rej(new Error("timeout")), ms),
            ),
          ]).catch(() => {});
        }
        return p;
      }
      held.add(key);
      return Promise.resolve(() => {
        held.delete(key);
        wakeNext(key);
      });
    },
  };
}