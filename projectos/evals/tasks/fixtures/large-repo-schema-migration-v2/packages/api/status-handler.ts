import { cancelSubtree, wireParentCancel } from "../scheduler/cancel.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import type { ApiRequest, ApiResponse, ApiServices } from "./types.ts";

/** GET /status/:jobId */
export function handleStatusGet(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  requireTenant(req);
  const jobId = String(req.body?.jobId ?? "");
  if (!jobId) return jsonError(400, "missing jobId");
  const node = services.dag.get(jobId);
  const job = services.state.list().find((j) => j.id === jobId);
  if (!node && !job) return jsonError(404, "unknown job");
  return jsonOk({
    jobId,
    status: node?.status ?? job?.status ?? "unknown",
    aborted: node?.controller.signal.aborted ?? false,
    children: services.dag.children(jobId),
  });
}

/** POST /cancel — cascade cancel through DAG children. */
export function handleCancel(
  req: ApiRequest,
  services: ApiServices,
): ApiResponse {
  requireTenant(req);
  const jobId = String(req.body?.jobId ?? "");
  if (!jobId) return jsonError(400, "missing jobId");
  const node = services.dag.get(jobId);
  if (!node) return jsonError(404, "unknown job");

  wireParentCancel(services.dag, jobId);
  const result = cancelSubtree(services.dag, jobId);
  for (const id of result.cancelled) {
    const job = services.state.list().find((j) => j.id === id);
    if (job) {
      services.state.upsert({
        ...job,
        status: "cancelled",
        updatedAt: Date.now(),
      });
    }
  }
  return jsonOk({
    cancelled: result.cancelled,
    rootAborted: node.controller.signal.aborted,
  });
}
