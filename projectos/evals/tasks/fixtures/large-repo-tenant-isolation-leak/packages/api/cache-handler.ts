import type { JobRecord } from "../core/types.ts";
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
