import { jsonOk } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

export function handleMetrics(
  _req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  const m = services.dispatcher.metrics();
  // BUG: drops agedBoosts / starvedPrevented from the response contract
  return jsonOk({
    dispatched: m.dispatched,
    pending: services.dispatcher.pending(),
  });
}
