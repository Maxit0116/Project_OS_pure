import type { JobId, RequestId, TenantId } from "./types.ts";

let seq = 0;

export function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}_${seq.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function jobId(): JobId {
  return nextId("job");
}

export function requestId(): RequestId {
  return nextId("req");
}

export function assertTenantId(value: string): TenantId {
  if (!value || value.includes(":")) {
    throw new Error(`invalid tenant id: ${value}`);
  }
  return value;
}
