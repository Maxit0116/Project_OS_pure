import type { TenantId, JobId, JobRecord } from "../core/types.ts";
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
