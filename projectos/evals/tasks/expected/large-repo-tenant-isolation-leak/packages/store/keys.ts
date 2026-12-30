import type { TenantId } from "../core/types.ts";

/** Build a tenant-scoped cache key. */
export function tenantCacheKey(tenantId: TenantId, key: string): string {
  return `${tenantId}::${key}`;
}

/** Build a tenant-scoped idempotency key. */
export function tenantIdempotencyKey(
  tenantId: TenantId,
  key: string,
): string {
  return `idem:${tenantId}::${key}`;
}

/** Distractor: legacy global key (must NOT be used for tenant data). */
export function legacyGlobalKey(key: string): string {
  return `global:${key}`;
}
