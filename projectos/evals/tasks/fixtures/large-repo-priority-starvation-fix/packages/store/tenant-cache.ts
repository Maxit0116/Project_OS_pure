import type { TenantId } from "../core/types.ts";
import { tenantCacheKey } from "./keys.ts";
import { MemoryBackend } from "./memory-backend.ts";
import type { CacheEntry, TenantCacheOptions } from "./types.ts";

export type TenantCache<V> = {
  get(tenantId: TenantId, key: string): V | undefined;
  set(tenantId: TenantId, key: string, value: V): void;
  delete(tenantId: TenantId, key: string): void;
  size(): number;
};

/**
 * Per-tenant TTL cache. Keys MUST incorporate tenantId so tenants never share entries.
 */
export function createTenantCache<V>(
  options: TenantCacheOptions,
): TenantCache<V> {
  const backend = new MemoryBackend<CacheEntry<V>>();
  const capacity = options.capacity ?? 1024;

  function get(tenantId: TenantId, key: string): V | undefined {
    const scoped = tenantCacheKey(tenantId, key);
    const hit = backend.get(scoped);
    if (!hit) return undefined;
    if (hit.expiresAt <= options.clock.now()) {
      backend.delete(scoped);
      return undefined;
    }
    if (hit.tenantId !== tenantId) {
      backend.delete(scoped);
      return undefined;
    }
    return hit.value;
  }

  function set(tenantId: TenantId, key: string, value: V): void {
    if (backend.size() >= capacity) {
      const first = backend.keys()[0];
      if (first) backend.delete(first);
    }
    backend.set(tenantCacheKey(tenantId, key), {
      value,
      tenantId,
      expiresAt: options.clock.now() + options.ttlMs,
    });
  }

  function del(tenantId: TenantId, key: string): void {
    backend.delete(tenantCacheKey(tenantId, key));
  }

  return { get, set, delete: del, size: () => backend.size() };
}
