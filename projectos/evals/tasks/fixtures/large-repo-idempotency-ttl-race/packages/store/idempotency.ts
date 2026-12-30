import type { Result } from "../core/result.ts";
import { err, ok } from "../core/result.ts";
import type { TenantId } from "../core/types.ts";
import { tenantIdempotencyKey } from "./keys.ts";
import { MemoryBackend } from "./memory-backend.ts";
import type { IdempotencyOptions, IdempotencyRecord } from "./types.ts";

export type IdempotencyStore<T> = {
  run(
    tenantId: TenantId,
    key: string,
    producer: () => Promise<T>,
  ): Promise<Result<T>>;
  peek(
    tenantId: TenantId,
    key: string,
  ): IdempotencyRecord<T> | undefined;
};

export function createIdempotencyStore<T>(
  options: IdempotencyOptions,
): IdempotencyStore<T> {
  const completed = new MemoryBackend<IdempotencyRecord<T>>();

  function peek(
    tenantId: TenantId,
    key: string,
  ): IdempotencyRecord<T> | undefined {
    const scoped = tenantIdempotencyKey(tenantId, key);
    // BUG: no TTL expiry check
    return completed.get(scoped);
  }

  async function run(
    tenantId: TenantId,
    key: string,
    producer: () => Promise<T>,
  ): Promise<Result<T>> {
    const scoped = tenantIdempotencyKey(tenantId, key);
    const existing = peek(tenantId, key);
    if (existing?.status === "completed") {
      return ok(existing.value);
    }
    if (existing?.status === "failed") {
      // BUG: replays cached errors
      return err(existing.error);
    }

    // BUG: no in-flight map — concurrent callers both execute producer
    try {
      const value = await producer();
      completed.set(scoped, {
        status: "completed",
        value,
        expiresAt: options.clock.now() + options.ttlMs,
      });
      return ok(value);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      completed.set(scoped, {
        status: "failed",
        error: message,
        expiresAt: options.clock.now() + options.ttlMs,
      });
      return err(message);
    }
  }

  return { run, peek };
}
