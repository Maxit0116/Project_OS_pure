import type { TenantRecord } from "./types.ts";
import { dayKeyFromDate, normalizeTenantId } from "./normalize.ts";

type Store = ReturnType<typeof import("./store.ts").createStore>;
type Cache = ReturnType<typeof import("./cache.ts").createCache>;

export function createService(deps: {
  store: Store;
  cache: Cache;
  clock: { now: () => Date };
}) {
  function cacheKey(tenantId: string, dayKey: string): string {
    // BUG: uses raw tenant id (case-sensitive) in cache key
    return `${tenantId}|${dayKey}`;
  }

  return {
    write(tenantId: string, value: string): void {
      const dayKey = dayKeyFromDate(deps.clock.now());
      const record: TenantRecord = {
        tenantId: normalizeTenantId(tenantId),
        dayKey,
        value,
      };
      deps.store.put(record);
      deps.cache.set(cacheKey(tenantId, dayKey), record);
    },
    lookup(tenantId: string): TenantRecord | undefined {
      const dayKey = dayKeyFromDate(deps.clock.now());
      const ck = cacheKey(tenantId, dayKey);
      const cached = deps.cache.get(ck);
      if (cached) return cached;
      const row = deps.store.get(tenantId, dayKey);
      if (row) deps.cache.set(ck, row);
      return row;
    },
  };
}
