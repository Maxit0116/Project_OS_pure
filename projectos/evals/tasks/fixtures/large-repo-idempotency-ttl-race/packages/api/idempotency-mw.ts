import { isOk } from "../core/result.ts";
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
