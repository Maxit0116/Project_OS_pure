import type { Clock } from "./clock.ts";
import { LruList } from "./lru.ts";

export type CacheOptions<V> = {
  capacity: number;
  ttlMs: number;
  clock: Clock;
  loader: (key: string) => Promise<V>;
};

type Entry<V> = { value: V; expiresAt: number };

export function createCache<V>(opts: CacheOptions<V>) {
  const store = new Map<string, Entry<V>>();
  const lru = new LruList<string>();
  const inflight = new Map<string, Promise<V>>();

  async function get(key: string): Promise<V> {
    const hit = store.get(key);
    if (hit && hit.expiresAt > opts.clock.now()) {
      lru.touch(key);
      return hit.value;
    }
    if (hit) {
      store.delete(key);
      lru.remove(key);
    }

    const pending = inflight.get(key);
    if (pending) return pending;

    const load = (async () => {
      try {
        const value = await opts.loader(key);
        while (store.size >= opts.capacity && !store.has(key)) {
          const victim = lru.evictTail();
          if (!victim) break;
          store.delete(victim);
        }
        store.set(key, { value, expiresAt: opts.clock.now() + opts.ttlMs });
        lru.touch(key);
        return value;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, load);
    return load;
  }

  function size(): number {
    return store.size;
  }

  return { get, size };
}
