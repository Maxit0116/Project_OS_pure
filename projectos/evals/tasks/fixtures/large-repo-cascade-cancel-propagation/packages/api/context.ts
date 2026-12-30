import type { TenantId } from "../core/types.ts";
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
