import type { FileMap } from "./file-map.js";

/** packages/store — tenant cache, idempotency, serialized state. */
export function storeFiles(): FileMap {
  return {
    "packages/store/types.ts": `import type { Clock } from "../core/clock.ts";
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
`,

    "packages/store/keys.ts": `import type { TenantId } from "../core/types.ts";

/** Build a tenant-scoped cache key. */
export function tenantCacheKey(tenantId: TenantId, key: string): string {
  return \`\${tenantId}::\${key}\`;
}

/** Build a tenant-scoped idempotency key. */
export function tenantIdempotencyKey(
  tenantId: TenantId,
  key: string,
): string {
  return \`idem:\${tenantId}::\${key}\`;
}

/** Distractor: legacy global key (must NOT be used for tenant data). */
export function legacyGlobalKey(key: string): string {
  return \`global:\${key}\`;
}
`,

    "packages/store/memory-backend.ts": `/** Minimal in-memory map backend (distractor / shared utility). */
export class MemoryBackend<V> {
  private readonly map = new Map<string, V>();

  get(key: string): V | undefined {
    return this.map.get(key);
  }

  set(key: string, value: V): void {
    this.map.set(key, value);
  }

  delete(key: string): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  size(): number {
    return this.map.size;
  }

  keys(): string[] {
    return [...this.map.keys()];
  }
}
`,

    "packages/store/metrics.ts": `export type StoreMetrics = {
  cacheHits: number;
  cacheMisses: number;
  idempotencyHits: number;
  idempotencyCoalesced: number;
};

export function createStoreMetrics(): StoreMetrics & {
  snapshot(): StoreMetrics;
} {
  const m: StoreMetrics = {
    cacheHits: 0,
    cacheMisses: 0,
    idempotencyHits: 0,
    idempotencyCoalesced: 0,
  };
  return {
    ...m,
    get cacheHits() {
      return m.cacheHits;
    },
    set cacheHits(v: number) {
      m.cacheHits = v;
    },
    get cacheMisses() {
      return m.cacheMisses;
    },
    set cacheMisses(v: number) {
      m.cacheMisses = v;
    },
    get idempotencyHits() {
      return m.idempotencyHits;
    },
    set idempotencyHits(v: number) {
      m.idempotencyHits = v;
    },
    get idempotencyCoalesced() {
      return m.idempotencyCoalesced;
    },
    set idempotencyCoalesced(v: number) {
      m.idempotencyCoalesced = v;
    },
    snapshot: () => ({ ...m }),
  };
}
`,

    "packages/store/tenant-cache.ts": `import type { TenantId } from "../core/types.ts";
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
`,

    "packages/store/idempotency.ts": `import type { Result } from "../core/result.ts";
import { err, ok } from "../core/result.ts";
import type { TenantId } from "../core/types.ts";
import { tenantIdempotencyKey } from "./keys.ts";
import { MemoryBackend } from "./memory-backend.ts";
import type { IdempotencyOptions, IdempotencyRecord } from "./types.ts";

export type IdempotencyStore<T> = {
  /**
   * Run \`producer\` once per tenant+key within TTL.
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
`,

    "packages/store/state-store.ts": `import { migrateToV2, parseSerializedState } from "../core/schema.ts";
import type { Clock } from "../core/clock.ts";
import type { JobRecord, SerializedStateV2 } from "../core/types.ts";

export type StateStore = {
  load(raw: unknown): SerializedStateV2;
  save(jobs: readonly JobRecord[]): SerializedStateV2;
  list(): readonly JobRecord[];
  upsert(job: JobRecord): void;
  clear(): void;
};

export function createStateStore(clock: Clock): StateStore {
  let jobs: JobRecord[] = [];

  return {
    load(raw: unknown): SerializedStateV2 {
      const parsed = parseSerializedState(raw);
      const v2 = migrateToV2(parsed, clock.now());
      jobs = v2.jobs.map((j) => ({ ...j, payload: { ...j.payload } }));
      return { version: 2, exportedAt: v2.exportedAt, jobs: [...jobs] };
    },
    save(next: readonly JobRecord[]): SerializedStateV2 {
      jobs = next.map((j) => ({ ...j, payload: { ...j.payload } }));
      return { version: 2, exportedAt: clock.now(), jobs: [...jobs] };
    },
    list: () => jobs.map((j) => ({ ...j, payload: { ...j.payload } })),
    upsert(job: JobRecord) {
      const idx = jobs.findIndex((j) => j.id === job.id);
      if (idx >= 0) jobs[idx] = { ...job, payload: { ...job.payload } };
      else jobs.push({ ...job, payload: { ...job.payload } });
    },
    clear() {
      jobs = [];
    },
  };
}
`,

    "packages/store/snapshots.ts": `import type { JobRecord } from "../core/types.ts";

/** Distractor: shallow snapshot helper unused by grading paths. */
export function snapshotJobs(jobs: readonly JobRecord[]): JobRecord[] {
  return jobs.map((j) => ({ ...j, payload: { ...j.payload } }));
}
`,

    "packages/store/index.ts": `export type {
  CacheEntry,
  TenantCacheOptions,
  IdempotencyRecord,
  IdempotencyOptions,
} from "./types.ts";
export {
  tenantCacheKey,
  tenantIdempotencyKey,
  legacyGlobalKey,
} from "./keys.ts";
export { MemoryBackend } from "./memory-backend.ts";
export { createStoreMetrics, type StoreMetrics } from "./metrics.ts";
export { createTenantCache, type TenantCache } from "./tenant-cache.ts";
export {
  createIdempotencyStore,
  type IdempotencyStore,
} from "./idempotency.ts";
export { createStateStore, type StateStore } from "./state-store.ts";
export { snapshotJobs } from "./snapshots.ts";
`,
  };
}
