import type { KeyedLock } from "./types.ts";

export type PoolSlot<T> = { key: string; value: T };

export function createResourcePool<T>(
  lock: KeyedLock,
  slots: PoolSlot<T>[],
): {
  withSlot<R>(keys: string[], fn: (values: T[]) => Promise<R> | R): Promise<R>;
} {
  return {
    async withSlot<R>(keys: string[], fn: (values: T[]) => Promise<R> | R): Promise<R> {
      const releases: Array<() => void> = [];
      const values: T[] = [];
      try {
        // BUG: acquire order follows caller keys — can deadlock with nested same-key
        for (const key of keys) {
          const release = await lock.acquire(key);
          releases.push(release);
          const slot = slots.find((s) => s.key === key);
          if (!slot) throw new Error(`unknown key ${key}`);
          values.push(slot.value);
        }
        return await fn(values);
      } finally {
        while (releases.length > 0) {
          releases.pop()?.();
        }
      }
    },
  };
}