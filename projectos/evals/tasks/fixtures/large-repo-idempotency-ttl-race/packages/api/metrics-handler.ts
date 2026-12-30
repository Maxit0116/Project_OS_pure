import { jsonOk } from "./context.ts";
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
