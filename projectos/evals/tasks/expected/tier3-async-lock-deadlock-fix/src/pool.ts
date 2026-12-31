import type { KeyedLock } from "./types.ts";

export type PoolSlot<T> = { key: string; value: T };

type NestState = { held: Set<string> };

/**
 * Resource pool that coalesces nested same-key `withSlot` calls so the
 * underlying non-reentrant keyed lock cannot deadlock on re-entry.
 */
export function createResourcePool<T>(
  lock: KeyedLock,
  slots: PoolSlot<T>[],
): {
  withSlot<R>(keys: string[], fn: (values: T[]) => Promise<R> | R): Promise<R>;
} {
  let nest: NestState | null = null;

  return {
    async withSlot<R>(
      keys: string[],
      fn: (values: T[]) => Promise<R> | R,
    ): Promise<R> {
      const createdNest = nest === null;
      if (createdNest) nest = { held: new Set() };
      const state = nest!;
      const releases: Array<() => void> = [];
      const values: T[] = [];
      try {
        const sorted = [...new Set(keys)].sort();
        for (const key of sorted) {
          const slot = slots.find((s) => s.key === key);
          if (!slot) throw new Error(`unknown key ${key}`);
          values.push(slot.value);
          if (state.held.has(key)) continue;
          const release = await lock.acquire(key);
          state.held.add(key);
          releases.push(() => {
            state.held.delete(key);
            release();
          });
        }
        return await fn(values);
      } finally {
        while (releases.length > 0) {
          releases.pop()?.();
        }
        if (createdNest) nest = null;
      }
    },
  };
}
