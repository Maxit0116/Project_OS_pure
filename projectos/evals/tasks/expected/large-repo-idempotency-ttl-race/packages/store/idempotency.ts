import type { Result } from "../core/result.ts";
import { err, ok } from "../core/result.ts";
import type { TenantId } from "../core/types.ts";
import { tenantIdempotencyKey } from "./keys.ts";
import { MemoryBackend } from "./memory-backend.ts";
import type { IdempotencyOptions, IdempotencyRecord } from "./types.ts";

export type IdempotencyStore<T> = {
  /**
   * Run `producer` once per tenant+key within TTL.
   * Concurrent callers MUST coalesce on the in-flight promise.
   * Failed results MUST NOT be cached for reuse.
   */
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
  const inflight = new Map<string, Promise<Result<T>>>();

  function peek(
    tenantId: TenantId,
    key: string,
  ): IdempotencyRecord<T> | undefined {
    const scoped = tenantIdempotencyKey(tenantId, key);
    const rec = completed.get(scoped);
    if (!rec) return undefined;
    if (rec.expiresAt <= options.clock.now()) {
      completed.delete(scoped);
      return undefined;
    }
    return rec;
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

    const pending = inflight.get(scoped);
    if (pending) return pending;

    const task = (async (): Promise<Result<T>> => {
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
        // Do NOT cache failures for reuse — only surface the error.
        return err(message);
      } finally {
        inflight.delete(scoped);
      }
    })();

    inflight.set(scoped, task);
    return task;
  }

  return { run, peek };
}
