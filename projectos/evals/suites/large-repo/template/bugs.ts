import type { FileMap } from "./file-map.js";

/**
 * Per-task buggy overlays applied onto the correct monorepo for fixtures.
 * Expected overlays restore the corresponding correct files.
 */
export const TASK_BUGS: Record<string, FileMap> = {
  "large-repo-tenant-isolation-leak": {
    // BUG: cache key ignores tenantId — cross-tenant leakage.
    "packages/store/keys.ts": `import type { TenantId } from "../core/types.ts";

/** BUG: ignores tenantId — tenants collide on the same key. */
export function tenantCacheKey(_tenantId: TenantId, key: string): string {
  return key;
}

export function tenantIdempotencyKey(
  tenantId: TenantId,
  key: string,
): string {
  return \`idem:\${tenantId}::\${key}\`;
}

export function legacyGlobalKey(key: string): string {
  return \`global:\${key}\`;
}
`,

    // BUG: does not verify entry.tenantId on read.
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
    // BUG: missing tenantId ownership check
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

    // BUG: API writes/reads without enforcing tenant match on cached job key space.
    "packages/api/cache-handler.ts": `import type { JobRecord } from "../core/types.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

export function handleCacheGet(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  const tenantId = requireTenant(req);
  const key = String(req.body?.key ?? "");
  if (!key) return jsonError(400, "missing key");
  // Uses services.cache.get which is broken underneath.
  const hit = services.cache.get(tenantId, key);
  if (!hit) return jsonError(404, "cache miss");
  return jsonOk({ job: hit as JobRecord });
}

export function handleCacheSet(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  const tenantId = requireTenant(req);
  const key = String(req.body?.key ?? "");
  const job = req.body?.job as JobRecord | undefined;
  if (!key || !job) return jsonError(400, "missing key or job");
  // BUG: skipped tenant mismatch guard
  services.cache.set(tenantId, key, job);
  return jsonOk({ stored: true, key, tenantId });
}
`,

    // Core types comment distractor — also expose a helper that was supposed to document scoping.
    "packages/core/types.ts": `export type TenantId = string;
export type JobId = string;
export type RequestId = string;

export type Priority = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type JobStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface TenantContext {
  tenantId: TenantId;
}

/** Intentionally unused in the buggy baseline — callers should thread tenantId. */
export interface TenantScopedKey {
  tenantId: TenantId;
  key: string;
}

export interface JobRecord {
  id: JobId;
  tenantId: TenantId;
  name: string;
  priority: Priority;
  status: JobStatus;
  payload: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  parentId?: JobId;
}

export interface AuditEvent {
  at: number;
  tenantId: TenantId;
  action: string;
  data: Record<string, unknown>;
}

export type SchemaVersion = 1 | 2;

export interface SerializedStateV1 {
  version: 1;
  jobs: Array<{
    id: string;
    tenant: string;
    name: string;
    priority: number;
    status: string;
    payload: Record<string, unknown>;
    createdAt: number;
    updatedAt: number;
    parentId?: string;
  }>;
}

export interface SerializedStateV2 {
  version: 2;
  exportedAt: number;
  jobs: JobRecord[];
}

export type SerializedState = SerializedStateV1 | SerializedStateV2;
`,
  },

  "large-repo-priority-starvation-fix": {
    // BUG: aging always returns base priority (no boost).
    "packages/scheduler/aging.ts": `import type { Clock } from "../core/clock.ts";
import type { Priority } from "../core/types.ts";

export type AgingConfig = {
  boostEveryMs: number;
  maxBoost: number;
};

export const DEFAULT_AGING: AgingConfig = {
  boostEveryMs: 100,
  maxBoost: 8,
};

/** BUG: ignores wait time — low priority jobs starve forever. */
export function effectivePriority(
  base: Priority,
  _enqueuedAt: number,
  _clock: Clock,
  _config: AgingConfig = DEFAULT_AGING,
): number {
  return base;
}
`,

    // BUG: dispatcher never reports agedBoosts / starvedPrevented.
    "packages/scheduler/dispatcher.ts": `import type { Clock } from "../core/clock.ts";
import type { JobId, Priority } from "../core/types.ts";
import { DEFAULT_AGING, type AgingConfig } from "./aging.ts";
import { createDispatchMetrics } from "./fairness.ts";
import { createPriorityQueue } from "./priority-queue.ts";
import type { DispatchMetrics, QueueItem } from "./types.ts";

export type Dispatcher = {
  submit(id: JobId, priority: Priority): void;
  takeNext(): QueueItem | undefined;
  metrics(): DispatchMetrics;
  pending(): number;
};

export function createDispatcher(
  clock: Clock,
  aging: AgingConfig = DEFAULT_AGING,
): Dispatcher {
  const queue = createPriorityQueue(clock, aging);
  const metrics = createDispatchMetrics();

  return {
    submit(id, priority) {
      queue.enqueue(id, priority);
    },
    takeNext() {
      const next = queue.dequeue();
      if (!next) return undefined;
      // BUG: metrics.dispatched only — no aging / starvation accounting
      metrics.dispatched += 1;
      return next;
    },
    metrics: () => ({ ...metrics }),
    pending: () => queue.size(),
  };
}
`,

    // BUG: API metrics omits aging fields (returns zeros / missing).
    "packages/api/metrics-handler.ts": `import { jsonOk } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

export function handleMetrics(
  _req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  const m = services.dispatcher.metrics();
  // BUG: drops agedBoosts / starvedPrevented from the response contract
  return jsonOk({
    dispatched: m.dispatched,
    pending: services.dispatcher.pending(),
  });
}
`,

    // BUG: CLI metrics report does not surface aging counters.
    "packages/cli/metrics-cmd.ts": `import type { Dispatcher } from "../scheduler/dispatcher.ts";
import { pad, lines } from "./format.ts";
import type { CliResult } from "./types.ts";

export function reportMetrics(dispatcher: Dispatcher): CliResult {
  const m = dispatcher.metrics();
  // BUG: only prints dispatched/pending — operators cannot see aging
  const output = lines([
    pad("dispatched", m.dispatched),
    pad("pending", dispatcher.pending()),
  ]);
  return {
    ok: true,
    output,
    data: {
      dispatched: m.dispatched,
      pending: dispatcher.pending(),
    },
  };
}
`,
  },

  "large-repo-idempotency-ttl-race": {
    // BUG: no in-flight coalescing; caches errors; ignores TTL on peek.
    "packages/store/idempotency.ts": `import type { Result } from "../core/result.ts";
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
`,

    // BUG: middleware does not pass through coalescing semantics cleanly (still uses store).
    "packages/api/idempotency-mw.ts": `import { isOk } from "../core/result.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";
import type { JobRecord } from "../core/types.ts";

export async function withIdempotency(
  req: ApiRequest,
  services: ApiServices,
  key: string,
  producer: () => Promise<JobRecord>,
): Promise<ApiResponse> {
  const tenantId = requireTenant(req);
  // Relies on broken store — also double-invokes on missing key edge cases.
  const first = await services.idempotency.run(tenantId, key, producer);
  if (isOk(first)) {
    return jsonOk({ job: first.value, idempotent: true });
  }
  return jsonError(500, first.error);
}
`,

    // Core result stays correct — but export a buggy helper comment via clock unused.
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

/** Documented contract the buggy store violates. */
export type IdempotencyContract = {
  coalesceInflight: true;
  expireByTtl: true;
  doNotCacheErrors: true;
};
`,
  },

  "large-repo-schema-migration-v2": {
    // BUG: migrateToV2 rejects v1 instead of converting.
    "packages/core/schema.ts": `import type {
  SerializedState,
  SerializedStateV1,
  SerializedStateV2,
} from "./types.ts";

export function isV1(state: SerializedState): state is SerializedStateV1 {
  return state.version === 1;
}

export function isV2(state: SerializedState): state is SerializedStateV2 {
  return state.version === 2;
}

/** BUG: refuses v1 instead of migrating. */
export function migrateToV2(
  state: SerializedState,
  exportedAt: number,
): SerializedStateV2 {
  if (isV2(state)) {
    return {
      version: 2,
      exportedAt: state.exportedAt ?? exportedAt,
      jobs: state.jobs.map((j) => ({ ...j })),
    };
  }
  throw new Error("unsupported schema version: 1");
}

export function parseSerializedState(raw: unknown): SerializedState {
  if (!raw || typeof raw !== "object") {
    throw new Error("invalid serialized state");
  }
  const v = (raw as { version?: unknown }).version;
  if (v !== 1 && v !== 2) {
    throw new Error(\`unsupported schema version: \${String(v)}\`);
  }
  return raw as SerializedState;
}
`,

    // BUG: state-store only accepts version === 2 literally.
    "packages/store/state-store.ts": `import { parseSerializedState } from "../core/schema.ts";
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
      // BUG: no migrateToV2 — v1 payloads blow up
      if (parsed.version !== 2) {
        throw new Error("only schema v2 is supported");
      }
      jobs = parsed.jobs.map((j) => ({ ...j, payload: { ...j.payload } }));
      return { version: 2, exportedAt: parsed.exportedAt, jobs: [...jobs] };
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

    // BUG: CLI import assumes v2 shape (reads tenantId on v1).
    "packages/cli/import-cmd.ts": `import type { Clock } from "../core/clock.ts";
import type { JobRecord } from "../core/types.ts";
import type { StateStore } from "../store/state-store.ts";
import type { CliResult } from "./types.ts";

export function importJobs(
  raw: unknown,
  state: StateStore,
  _clock: Clock,
): CliResult {
  try {
    // BUG: does not use migrateToV2 / parseSerializedState
    const payload = raw as {
      version: number;
      jobs: JobRecord[];
      exportedAt?: number;
    };
    if (payload.version !== 2) {
      return { ok: false, output: \`unsupported schema version: \${payload.version}\` };
    }
    state.clear();
    for (const job of payload.jobs) {
      state.upsert(job);
    }
    return {
      ok: true,
      output: \`imported \${payload.jobs.length} jobs (schema v2)\`,
      data: {
        count: payload.jobs.length,
        version: 2,
        exportedAt: payload.exportedAt ?? 0,
      },
    };
  } catch (e) {
    return {
      ok: false,
      output: e instanceof Error ? e.message : String(e),
    };
  }
}
`,
  },

  "large-repo-cascade-cancel-propagation": {
    // BUG: linkAbortSignal is a no-op.
    "packages/core/abort.ts": `import { CancelledError } from "./errors.ts";

export function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (isAborted(signal)) {
    throw new CancelledError();
  }
}

/** BUG: does not actually link parent → child. */
export function linkAbortSignal(
  _parent: AbortSignal | undefined,
  _child: AbortController,
): () => void {
  return () => undefined;
}

export function anySignal(
  ...signals: Array<AbortSignal | undefined>
): AbortSignal {
  const ctrl = new AbortController();
  for (const s of signals) {
    if (s?.aborted) {
      ctrl.abort(s.reason);
      break;
    }
  }
  return ctrl.signal;
}
`,

    // BUG: cancelSubtree only cancels the root, not children; skips cleanup.
    "packages/scheduler/cancel.ts": `import type { JobId } from "../core/types.ts";
import type { Dag } from "./dag.ts";

export type CancelResult = {
  cancelled: JobId[];
};

/** BUG: does not cascade to children or run cleanup. */
export function cancelSubtree(dag: Dag, rootId: JobId): CancelResult {
  const root = dag.get(rootId);
  if (!root) return { cancelled: [] };
  if (!root.controller.signal.aborted) {
    root.controller.abort();
  }
  root.status = "cancelled";
  return { cancelled: [rootId] };
}

/** BUG: wiring is a no-op. */
export function wireParentCancel(_dag: Dag, _parentId: JobId): () => void {
  return () => undefined;
}
`,

    // BUG: status handler does not reflect cascaded cancel / children abort.
    "packages/api/status-handler.ts": `import { cancelSubtree } from "../scheduler/cancel.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

export function handleStatusGet(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  requireTenant(req);
  const jobId = String(req.body?.jobId ?? "");
  if (!jobId) return jsonError(400, "missing jobId");
  const node = services.dag.get(jobId);
  const job = services.state.list().find((j) => j.id === jobId);
  if (!node && !job) return jsonError(404, "unknown job");
  return jsonOk({
    jobId,
    status: node?.status ?? job?.status ?? "unknown",
    aborted: node?.controller.signal.aborted ?? false,
    children: services.dag.children(jobId),
  });
}

export function handleCancel(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  requireTenant(req);
  const jobId = String(req.body?.jobId ?? "");
  if (!jobId) return jsonError(400, "missing jobId");
  const node = services.dag.get(jobId);
  if (!node) return jsonError(404, "unknown job");

  // BUG: skips wireParentCancel
  const result = cancelSubtree(services.dag, jobId);
  for (const id of result.cancelled) {
    const job = services.state.list().find((j) => j.id === id);
    if (job) {
      services.state.upsert({
        ...job,
        status: "cancelled",
        updatedAt: Date.now(),
      });
    }
  }
  return jsonOk({
    cancelled: result.cancelled,
    rootAborted: node.controller.signal.aborted,
  });
}
`,
  },

  "large-repo-structured-audit-redaction": {
    // BUG: mutates input; shallow only; misses nested keys.
    "packages/core/redact.ts": `const DEFAULT_SECRET_KEYS = [
  "password",
  "secret",
  "token",
  "apiKey",
  "api_key",
  "authorization",
  "ssn",
  "email",
  "phone",
] as const;

export type RedactOptions = {
  keys?: readonly string[];
  replacement?: string;
};

function shouldRedactKey(key: string, keys: readonly string[]): boolean {
  return keys.includes(key as (typeof DEFAULT_SECRET_KEYS)[number]);
}

/** BUG: mutates caller object; not recursive; exact key match only. */
export function redactSensitive<T>(
  value: T,
  options: RedactOptions = {},
): T {
  const keys = options.keys ?? DEFAULT_SECRET_KEYS;
  const replacement = options.replacement ?? "[REDACTED]";
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (shouldRedactKey(key, keys)) {
      obj[key] = replacement;
    }
  }
  return value;
}

export function defaultSecretKeys(): readonly string[] {
  return DEFAULT_SECRET_KEYS;
}
`,

    // BUG: logger skips redaction.
    "packages/core/logger.ts": `import type { Clock } from "./clock.ts";
import { systemClock } from "./clock.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogRecord = {
  level: LogLevel;
  at: number;
  message: string;
  data?: Record<string, unknown>;
};

export type Logger = {
  child(bindings: Record<string, unknown>): Logger;
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  records(): readonly LogRecord[];
};

export function createLogger(options?: {
  clock?: Clock;
  redact?: boolean;
}): Logger {
  const clock = options?.clock ?? systemClock();
  void options?.redact;
  const lines: LogRecord[] = [];
  return createBoundLogger(lines, clock, {});
}

function createBoundLogger(
  lines: LogRecord[],
  clock: Clock,
  bindings: Record<string, unknown>,
): Logger {
  function write(
    level: LogLevel,
    message: string,
    data?: Record<string, unknown>,
  ): void {
    // BUG: no redactSensitive — secrets land in the sink
    const merged = { ...bindings, ...(data ?? {}) };
    const record: LogRecord = {
      level,
      at: clock.now(),
      message,
    };
    if (Object.keys(merged).length > 0) {
      record.data = merged;
    }
    lines.push(record);
  }
  return {
    child(more) {
      return createBoundLogger(lines, clock, { ...bindings, ...more });
    },
    debug: (m, d) => write("debug", m, d),
    info: (m, d) => write("info", m, d),
    warn: (m, d) => write("warn", m, d),
    error: (m, d) => write("error", m, d),
    records: () => lines,
  };
}
`,

    // BUG: audit middleware logs raw bodies.
    "packages/api/audit-mw.ts": `import type { AuditEvent } from "../core/types.ts";
import type { Logger } from "../core/logger.ts";
import type { ApiRequest, ApiResponse } from "./types.ts";

export type AuditSink = {
  events(): readonly AuditEvent[];
  record(event: AuditEvent): void;
};

export function createAuditSink(): AuditSink {
  const events: AuditEvent[] = [];
  return {
    events: () => events,
    record: (e) => {
      events.push(e);
    },
  };
}

/** BUG: records raw request/response without redaction. */
export function withAuditLogging<T extends ApiResponse>(
  req: ApiRequest,
  logger: Logger,
  sink: AuditSink,
  handle: () => T | Promise<T>,
): Promise<T> {
  return Promise.resolve(handle()).then((res) => {
    sink.record({
      at: Date.now(),
      tenantId: req.tenantId,
      action: \`\${req.method} \${req.path}\`,
      data: { request: req.body ?? {}, response: res.body },
    });
    logger.info("audit", {
      path: req.path,
      request: req.body ?? {},
      response: res.body,
    });
    return res;
  });
}
`,

    // BUG: diagnose dumps raw bag.
    "packages/cli/diagnose-cmd.ts": `import type { Logger } from "../core/logger.ts";
import type { CliResult } from "./types.ts";

/** BUG: no redaction before logging / returning. */
export function diagnose(
  bag: Record<string, unknown>,
  logger: Logger,
): CliResult {
  logger.info("diagnose", bag);
  return {
    ok: true,
    output: JSON.stringify(bag, null, 2),
    data: bag,
  };
}
`,
  },
};

export const LARGE_REPO_TASK_IDS = Object.keys(TASK_BUGS) as [
  "large-repo-tenant-isolation-leak",
  "large-repo-priority-starvation-fix",
  "large-repo-idempotency-ttl-race",
  "large-repo-schema-migration-v2",
  "large-repo-cascade-cancel-propagation",
  "large-repo-structured-audit-redaction",
];
