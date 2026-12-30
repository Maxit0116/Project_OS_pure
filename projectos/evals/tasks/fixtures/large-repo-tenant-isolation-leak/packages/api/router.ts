import { handleCacheGet, handleCacheSet } from "./cache-handler.ts";
import { handleJobCreate } from "./jobs-handler.ts";
import { handleCancel, handleStatusGet } from "./status-handler.ts";
import { handleMetrics } from "./metrics-handler.ts";
import { jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

export async function routeRequest(
  req: ApiRequest,
  services: ApiServices,
): Promise<ApiResponse> {
  const { method, path } = req;
  if (method === "GET" && path === "/cache") {
    return handleCacheGet(req, services);
  }
  if (method === "POST" && path === "/cache") {
    return handleCacheSet(req, services);
  }
  if (method === "POST" && path === "/jobs") {
    return handleJobCreate(req, services);
  }
  if (method === "GET" && path === "/status") {
    return handleStatusGet(req, services);
  }
  if (method === "POST" && path === "/cancel") {
    return handleCancel(req, services);
  }
  if (method === "GET" && path === "/metrics") {
    return handleMetrics(req, services);
  }
  return jsonError(404, `unknown route ${method} ${path}`);
}
