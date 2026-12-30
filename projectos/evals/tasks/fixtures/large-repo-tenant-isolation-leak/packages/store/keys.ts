import type { TenantId } from "../core/types.ts";

/** BUG: ignores tenantId — tenants collide on the same key. */
export function tenantCacheKey(_tenantId: TenantId, key: string): string {
  return key;
}

export function tenantIdempotencyKey(
  tenantId: TenantId,
  key: string,
): string {
  return `idem:${tenantId}::${key}`;
}

export function legacyGlobalKey(key: string): string {
  return `global:${key}`;
}
