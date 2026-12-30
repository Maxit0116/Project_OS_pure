import type { FileMap } from "./file-map.js";

/** packages/core — shared types, logging, schema, abort, redaction. */
export function coreFiles(): FileMap {
  return {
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

    "packages/core/result.ts": `export type Ok<T> = { ok: true; value: T };
export type Err<E = string> = { ok: false; error: E };
export type Result<T, E = string> = Ok<T> | Err<E>;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err<E = string>(error: E): Err<E> {
  return { ok: false, error };
}

export function isOk<T, E>(r: Result<T, E>): r is Ok<T> {
  return r.ok;
}

export function isErr<T, E>(r: Result<T, E>): r is Err<E> {
  return !r.ok;
}
`,

    "packages/core/clock.ts": `export interface Clock {
  now(): number;
}

export function systemClock(): Clock {
  return { now: () => Date.now() };
}

export function fakeClock(start = 0): Clock & { advance(ms: number): void } {
  let t = start;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
  };
}
`,

    "packages/core/errors.ts": `export class AtlasError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "AtlasError";
  }
}

export class NotFoundError extends AtlasError {
  constructor(message: string) {
    super("not_found", message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends AtlasError {
  constructor(message: string) {
    super("conflict", message);
    this.name = "ConflictError";
  }
}

export class CancelledError extends AtlasError {
  constructor(message = "operation cancelled") {
    super("cancelled", message);
    this.name = "CancelledError";
  }
}
`,

    "packages/core/ids.ts": `import type { JobId, RequestId, TenantId } from "./types.ts";

let seq = 0;

export function nextId(prefix: string): string {
  seq += 1;
  return \`\${prefix}_\${seq.toString(36)}_\${Math.random().toString(36).slice(2, 8)}\`;
}

export function jobId(): JobId {
  return nextId("job");
}

export function requestId(): RequestId {
  return nextId("req");
}

export function assertTenantId(value: string): TenantId {
  if (!value || value.includes(":")) {
    throw new Error(\`invalid tenant id: \${value}\`);
  }
  return value;
}
`,

    "packages/core/deep-clone.ts": `/** Structured clone for JSON-compatible values (no functions / cycles). */
export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
`,

    "packages/core/hash.ts": `/** Stable non-crypto hash for cache sharding / distractor metrics. */
export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
`,

    "packages/core/abort.ts": `import { CancelledError } from "./errors.ts";

/** True when the signal has already aborted. */
export function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

/** Throw CancelledError when aborted. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (isAborted(signal)) {
    throw new CancelledError();
  }
}

/**
 * Link parent abort → child controller.abort().
 * Returns a dispose function that removes the listener.
 */
export function linkAbortSignal(
  parent: AbortSignal | undefined,
  child: AbortController,
): () => void {
  if (!parent) return () => undefined;
  if (parent.aborted) {
    child.abort(parent.reason);
    return () => undefined;
  }
  const onAbort = (): void => {
    child.abort(parent.reason);
  };
  parent.addEventListener("abort", onAbort, { once: true });
  return () => parent.removeEventListener("abort", onAbort);
}

/** Combine multiple signals into one that aborts when any source aborts. */
export function anySignal(
  ...signals: Array<AbortSignal | undefined>
): AbortSignal {
  const ctrl = new AbortController();
  const disposers: Array<() => void> = [];
  for (const s of signals) {
    if (!s) continue;
    disposers.push(linkAbortSignal(s, ctrl));
  }
  if (ctrl.signal.aborted) {
    for (const d of disposers) d();
  }
  return ctrl.signal;
}
`,

    "packages/core/redact.ts": `import { deepClone } from "./deep-clone.ts";

const DEFAULT_SECRET_KEYS = [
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

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

function shouldRedactKey(key: string, keys: readonly string[]): boolean {
  const n = normalizeKey(key);
  return keys.some((k) => normalizeKey(k) === n || n.includes(normalizeKey(k)));
}

/**
 * Recursively redact PII/secret fields.
 * MUST NOT mutate the caller-provided value — always return a deep copy.
 */
export function redactSensitive<T>(
  value: T,
  options: RedactOptions = {},
): T {
  const keys = options.keys ?? DEFAULT_SECRET_KEYS;
  const replacement = options.replacement ?? "[REDACTED]";
  const cloned = deepClone(value);
  return redactInPlace(cloned, keys, replacement) as T;
}

function redactInPlace(
  value: unknown,
  keys: readonly string[],
  replacement: string,
): unknown {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = redactInPlace(value[i], keys, replacement);
    }
    return value;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (shouldRedactKey(key, keys)) {
        obj[key] = replacement;
      } else {
        obj[key] = redactInPlace(obj[key], keys, replacement);
      }
    }
    return obj;
  }
  return value;
}

export function defaultSecretKeys(): readonly string[] {
  return DEFAULT_SECRET_KEYS;
}
`,

    "packages/core/logger.ts": `import type { Clock } from "./clock.ts";
import { systemClock } from "./clock.ts";
import { redactSensitive } from "./redact.ts";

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
  const doRedact = options?.redact !== false;
  const lines: LogRecord[] = [];
  return createBoundLogger(lines, clock, doRedact, {});
}

function createBoundLogger(
  lines: LogRecord[],
  clock: Clock,
  doRedact: boolean,
  bindings: Record<string, unknown>,
): Logger {
  function write(
    level: LogLevel,
    message: string,
    data?: Record<string, unknown>,
  ): void {
    const merged = { ...bindings, ...(data ?? {}) };
    const safe = doRedact ? redactSensitive(merged) : deepCopyNoRedact(merged);
    const payload = doRedact ? safe : merged;
    const record: LogRecord = {
      level,
      at: clock.now(),
      message,
    };
    if (Object.keys(payload).length > 0) {
      record.data = payload;
    }
    lines.push(record);
  }
  return {
    child(more) {
      return createBoundLogger(lines, clock, doRedact, {
        ...bindings,
        ...more,
      });
    },
    debug: (m, d) => write("debug", m, d),
    info: (m, d) => write("info", m, d),
    warn: (m, d) => write("warn", m, d),
    error: (m, d) => write("error", m, d),
    records: () => lines,
  };
}

function deepCopyNoRedact(
  value: Record<string, unknown>,
): Record<string, unknown> {
  return { ...value };
}
`,

    "packages/core/schema.ts": `import type {
  JobRecord,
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

/** Migrate any supported serialized state to v2. */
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
  return {
    version: 2,
    exportedAt,
    jobs: state.jobs.map(
      (j): JobRecord => ({
        id: j.id,
        tenantId: j.tenant,
        name: j.name,
        priority: clampPriority(j.priority),
        status: j.status as JobRecord["status"],
        payload: { ...j.payload },
        createdAt: j.createdAt,
        updatedAt: j.updatedAt,
        ...(j.parentId ? { parentId: j.parentId } : {}),
      }),
    ),
  };
}

function clampPriority(n: number): JobRecord["priority"] {
  const p = Math.max(0, Math.min(9, Math.floor(n)));
  return p as JobRecord["priority"];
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

    "packages/core/index.ts": `export type {
  TenantId,
  JobId,
  RequestId,
  Priority,
  JobStatus,
  TenantContext,
  JobRecord,
  AuditEvent,
  SchemaVersion,
  SerializedState,
  SerializedStateV1,
  SerializedStateV2,
} from "./types.ts";
export {
  ok,
  err,
  isOk,
  isErr,
  type Ok,
  type Err,
  type Result,
} from "./result.ts";
export { systemClock, fakeClock, type Clock } from "./clock.ts";
export {
  AtlasError,
  NotFoundError,
  ConflictError,
  CancelledError,
} from "./errors.ts";
export { nextId, jobId, requestId, assertTenantId } from "./ids.ts";
export { deepClone } from "./deep-clone.ts";
export { fnv1a } from "./hash.ts";
export {
  isAborted,
  throwIfAborted,
  linkAbortSignal,
  anySignal,
} from "./abort.ts";
export {
  redactSensitive,
  defaultSecretKeys,
  type RedactOptions,
} from "./redact.ts";
export { createLogger, type Logger, type LogRecord, type LogLevel } from "./logger.ts";
export {
  isV1,
  isV2,
  migrateToV2,
  parseSerializedState,
} from "./schema.ts";
`,
  };
}
