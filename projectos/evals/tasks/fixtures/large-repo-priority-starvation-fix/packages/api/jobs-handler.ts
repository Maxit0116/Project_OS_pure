import { jobId as newJobId } from "../core/ids.ts";
import type { JobRecord, Priority } from "../core/types.ts";
import { requireTenant, jsonOk, jsonError } from "./context.ts";
import { withIdempotency } from "./idempotency-mw.ts";
import type {
  ApiRequest,
  ApiResponse,
  ApiServices,
  JobCreateBody,
} from "./types.ts";

export async function handleJobCreate(
  req: ApiRequest,
  services: ApiServices,
): Promise<ApiResponse> {
  const tenantId = requireTenant(req);
  const body = (req.body ?? {}) as JobCreateBody;
  if (!body.name) return jsonError(400, "missing name");

  const create = async (): Promise<JobRecord> => {
    const id = body.id ?? newJobId();
    const priority = clampPriority(body.priority ?? 5);
    const now = Date.now();
    const job: JobRecord = {
      id,
      tenantId,
      name: body.name,
      priority,
      status: "queued",
      payload: { ...(body.payload ?? {}) },
      createdAt: now,
      updatedAt: now,
      ...(body.parentId ? { parentId: body.parentId } : {}),
    };
    services.state.upsert(job);
    services.dispatcher.submit(id, priority);
    services.dag.add(id, body.parentId ? [body.parentId] : []);
    services.cache.set(tenantId, id, job);
    services.logger.info("job.created", {
      jobId: id,
      tenantId,
      // may include secrets in payload — logger redacts
      payload: job.payload,
    });
    return job;
  };

  if (body.idempotencyKey) {
    return withIdempotency(req, services, body.idempotencyKey, create);
  }
  const job = await create();
  return jsonOk({ job });
}

function clampPriority(n: number): Priority {
  const p = Math.max(0, Math.min(9, Math.floor(n)));
  return p as Priority;
}
