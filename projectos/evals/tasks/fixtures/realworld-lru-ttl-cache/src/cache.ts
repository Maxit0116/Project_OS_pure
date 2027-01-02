import type { Clock } from "./clock.ts";
import { LruList } from "./lru.ts";

export type CacheOptions<V> = {
  capacity: number;
  ttlMs: number;
  clock: Clock;
  loader: (key: string) => Promise<V>;
};

type Entry<V> = { value: V; expiresAt: number };

/**
 * BUGS:
 * - TTL ignored on get (never expires)
 * - No stampede protection (parallel loads for same key)
 * - Capacity eviction uses insertion order incorrectly when touch is wrong
 */
export function createCache<V>(opts: CacheOptions<V>) {
  const store = new Map<string, Entry<V>>();
  const lru = new LruList<string>();

  async function get(key: string): Promise<V> {
    const hit = store.get(key);
    if (hit) {
      // BUG: no TTL check
      lru.touch(key);
      return hit.value;
    }
    // BUG: no in-flight dedupe
    const value = await opts.loader(key);
    if (store.size >= opts.capacity && !store.has(key)) {
      const victim = lru.evictTail();
      if (victim) store.delete(victim);
    }
    store.set(key, { value, expiresAt: opts.clock.now() + opts.ttlMs });
    lru.touch(key);
    return value;
  }

  function size(): number {
    return store.size;
  }

  return { get, size };
}
