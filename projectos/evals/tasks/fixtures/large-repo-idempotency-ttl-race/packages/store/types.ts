import type { Clock } from "../core/clock.ts";
import type { TenantId } from "../core/types.ts";

export type CacheEntry<V> = {
  value: V;
  expiresAt: number;
  tenantId: TenantId;
};

export type TenantCacheOptions = {
  clock: Clock;
  ttlMs: number;
  capacity?: number;
};

export type IdempotencyRecord<T> =
  | { status: "completed"; value: T; expiresAt: number }
  | { status: "failed"; error: string; expiresAt: number };

export type IdempotencyOptions = {
  clock: Clock;
  ttlMs: number;
};

/** Documented contract the buggy store violates. */
export type IdempotencyContract = {
  coalesceInflight: true;
  expireByTtl: true;
  doNotCacheErrors: true;
};
