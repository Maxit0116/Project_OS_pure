import type { FileMap } from "./file-map.js";

/** packages/api — HTTP-like handlers, middleware, metrics. */
export function apiFiles(): FileMap {
  return {
    "packages/api/types.ts": `import type { TenantId, JobId, JobRecord } from "../core/types.ts";
import type { Logger } from "../core/logger.ts";
import type { TenantCache } from "../store/tenant-cache.ts";
import type { IdempotencyStore } from "../store/idempotency.ts";
import type { Dispatcher } from "../scheduler/dispatcher.ts";
import type { Dag } from "../scheduler/dag.ts";
import type { StateStore } from "../store/state-store.ts";

export type ApiRequest = {
  tenantId: TenantId;
  path: string;
  method: "GET" | "POST" | "DELETE";
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

export type ApiResponse = {
  status: number;
  body: Record<string, unknown>;
};

export type ApiServices = {
  logger: Logger;
  cache: TenantCache<JobRecord>;
  idempotency: IdempotencyStore<JobRecord>;
  dispatcher: Dispatcher;
  dag: Dag;
  state: StateStore;
};

export type JobCreateBody = {
  id?: JobId;
  name: string;
  priority?: number;
  payload?: Record<string, unknown>;
  parentId?: JobId;
  idempotencyKey?: string;
};
`,

    "packages/api/context.ts": `import type { TenantId } from "../core/types.ts";
import { assertTenantId } from "../core/ids.ts";
import type { ApiRequest } from "./types.ts";

export function requireTenant(req: ApiRequest): TenantId {
  return assertTenantId(req.tenantId);
}

export function jsonOk(body: Record<string, unknown>): {
  status: number;
  body: Record<string, unknown>;
} {
  return { status: 200, body };
}

export function jsonError(
  status: number,
  message: string,
): { status: number; body: Record<string, unknown> } {
  return { status, body: { error: message } };
}
`,

    "packages/api/cors.ts": `/** Distractor CORS helper — unused by graded paths. */
export function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,DELETE",
  };
}
`,

    "packages/api/cache-handler.ts": `import type { JobRecord } from "../core/types.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

/** GET /cache/:key — tenant-scoped cache lookup. */
export function handleCacheGet(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  const tenantId = requireTenant(req);
  const key = String(req.body?.key ?? "");
  if (!key) return jsonError(400, "missing key");
  const hit = services.cache.get(tenantId, key);
  if (!hit) return jsonError(404, "cache miss");
  return jsonOk({ job: hit as JobRecord });
}

/** POST /cache — tenant-scoped cache write. */
export function handleCacheSet(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  const tenantId = requireTenant(req);
  const key = String(req.body?.key ?? "");
  const job = req.body?.job as JobRecord | undefined;
  if (!key || !job) return jsonError(400, "missing key or job");
  if (job.tenantId !== tenantId) {
    return jsonError(403, "tenant mismatch");
  }
  services.cache.set(tenantId, key, job);
  return jsonOk({ stored: true, key, tenantId });
}
`,

    "packages/api/jobs-handler.ts": `import { jobId as newJobId } from "../core/ids.ts";
import type { JobRecord, Priority } from "../core/types.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import { withIdempotency } from "./idempotency-mw.ts";
import type {
  ApiRequest,
  ApiResponse,
  ApiServices,
  JobCreateBody,
} from "./types.ts";

export async function handleJobCreate(
  req: ApiRequest,
  services: ApiServices,
): Promise<ApiResponse> {
  const tenantId = requireTenant(req);
  const body = (req.body ?? {}) as JobCreateBody;
  if (!body.name) return jsonError(400, "missing name");

  const create = async (): Promise<JobRecord> => {
    const id = body.id ?? newJobId();
    const priority = clampPriority(body.priority ?? 5);
    const now = Date.now();
    const job: JobRecord = {
      id,
      tenantId,
      name: body.name,
      priority,
      status: "queued",
      payload: { ...(body.payload ?? {}) },
      createdAt: now,
      updatedAt: now,
      ...(body.parentId ? { parentId: body.parentId } : {}),
    };
    services.state.upsert(job);
    services.dispatcher.submit(id, priority);
    services.dag.add(id, body.parentId ? [body.parentId] : []);
    services.cache.set(tenantId, id, job);
    services.logger.info("job.created", {
      jobId: id,
      tenantId,
      // may include secrets in payload — logger redacts
      payload: job.payload,
    });
    return job;
  };

  if (body.idempotencyKey) {
    return withIdempotency(req, services, body.idempotencyKey, create);
  }
  const job = await create();
  return jsonOk({ job });
}

function clampPriority(n: number): Priority {
  const p = Math.max(0, Math.min(9, Math.floor(n)));
  return p as Priority;
}
`,

    "packages/api/status-handler.ts": `import { cancelSubtree, wireParentCancel } from "../scheduler/cancel.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

/** GET /status/:jobId */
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

/** POST /cancel — cascade cancel through DAG children. */
export function handleCancel(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  requireTenant(req);
  const jobId = String(req.body?.jobId ?? "");
  if (!jobId) return jsonError(400, "missing jobId");
  const node = services.dag.get(jobId);
  if (!node) return jsonError(404, "unknown job");

  wireParentCancel(services.dag, jobId);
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
  const result = await services.idempotency.run(tenantId, key, producer);
  if (isOk(result)) {
    return jsonOk({ job: result.value, idempotent: true });
  }
  return jsonError(500, result.error);
}
`,

    "packages/api/audit-mw.ts": `import { redactSensitive } from "../core/redact.ts";
import type { AuditEvent } from "../core/types.ts";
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

/**
 * Wrap a handler so request/response bodies are audit-logged with PII redacted.
 * Must not mutate the original request body object.
 */
export function withAuditLogging<T extends ApiResponse>(
  req: ApiRequest,
  logger: Logger,
  sink: AuditSink,
  handle: () => T | Promise<T>,
): Promise<T> {
  return Promise.resolve(handle()).then((res) => {
    const safeBody = redactSensitive({ ...(req.body ?? {}) });
    const safeRes = redactSensitive({ ...res.body });
    // Ensure caller object was not mutated
    sink.record({
      at: Date.now(),
      tenantId: req.tenantId,
      action: \`\${req.method} \${req.path}\`,
      data: { request: safeBody, response: safeRes },
    });
    logger.info("audit", {
      path: req.path,
      request: safeBody,
      response: safeRes,
    });
    return res;
  });
}
`,

    "packages/api/metrics-handler.ts": `import { jsonOk } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

/** GET /metrics — dispatcher aging / fairness counters. */
export function handleMetrics(
  _req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  const m = services.dispatcher.metrics();
  return jsonOk({
    dispatched: m.dispatched,
    agedBoosts: m.agedBoosts,
    starvedPrevented: m.starvedPrevented,
    pending: services.dispatcher.pending(),
  });
}
`,

    "packages/api/router.ts": `import { handleCacheGet, handleCacheSet } from "./cache-handler.ts";
import { handleJobCreate } from "./jobs-handler.ts";
import { handleCancel, handleStatusGet } from "./status-handler.ts";
import { handleMetrics } from "./metrics-handler.ts";
import { jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

export async function routeRequest(
  req: ApiRequest,
  services: ApiServices,
): Promise<ApiResponse> {
  const { method, path } = req;
  if (method === "GET" && path === "/cache") {
    return handleCacheGet(req, services);
  }
  if (method === "POST" && path === "/cache") {
    return handleCacheSet(req, services);
  }
  if (method === "POST" && path === "/jobs") {
    return handleJobCreate(req, services);
  }
  if (method === "GET" && path === "/status") {
    return handleStatusGet(req, services);
  }
  if (method === "POST" && path === "/cancel") {
    return handleCancel(req, services);
  }
  if (method === "GET" && path === "/metrics") {
    return handleMetrics(req, services);
  }
  return jsonError(404, \`unknown route \${method} \${path}\`);
}
`,

    "packages/api/index.ts": `export type {
  ApiRequest,
  ApiResponse,
  ApiServices,
  JobCreateBody,
} from "./types.ts";
export { requireTenant, jsonOk, jsonError } from "./context.ts";
export { corsHeaders } from "./cors.ts";
export { handleCacheGet, handleCacheSet } from "./cache-handler.ts";
export { handleJobCreate } from "./jobs-handler.ts";
export { handleStatusGet, handleCancel } from "./status-handler.ts";
export { withIdempotency } from "./idempotency-mw.ts";
export {
  createAuditSink,
  withAuditLogging,
  type AuditSink,
} from "./audit-mw.ts";
export { handleMetrics } from "./metrics-handler.ts";
export { routeRequest } from "./router.ts";
`,
  };
}
