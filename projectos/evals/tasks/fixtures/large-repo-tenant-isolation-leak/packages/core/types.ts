export type TenantId = string;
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
