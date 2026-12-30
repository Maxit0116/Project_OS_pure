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
  const result = await services.idempotency.run(tenantId, key, producer);
  if (isOk(result)) {
    return jsonOk({ job: result.value, idempotent: true });
  }
  return jsonError(500, result.error);
}
