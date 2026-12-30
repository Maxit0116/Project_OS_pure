import type { JobRecord } from "../core/types.ts";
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
