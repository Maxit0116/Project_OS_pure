import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fakeClock, createLogger } from "./packages/core/index.ts";
import { createTenantCache, createIdempotencyStore, createStateStore } from "./packages/store/index.ts";
import { createDispatcher, createDag, cancelSubtree, wireParentCancel, DEFAULT_AGING } from "./packages/scheduler/index.ts";
import {
  handleCacheGet,
  handleCacheSet,
  handleCancel,
  handleStatusGet,
  handleMetrics,
  withAuditLogging,
  createAuditSink,
  withIdempotency,
} from "./packages/api/index.ts";
import { importJobs, diagnose, reportMetrics } from "./packages/cli/index.ts";
import type { ApiServices } from "./packages/api/types.ts";
import type { JobRecord as JR } from "./packages/core/types.ts";

function servicesAt(clock = fakeClock(0)): ApiServices & { clock: ReturnType<typeof fakeClock> } {
  const logger = createLogger({ clock, redact: true });
  const cache = createTenantCache<JR>({ clock, ttlMs: 10_000 });
  const idempotency = createIdempotencyStore<JR>({ clock, ttlMs: 1_000 });
  const dispatcher = createDispatcher(clock, DEFAULT_AGING);
  const dag = createDag();
  const state = createStateStore(clock);
  return { logger, cache, idempotency, dispatcher, dag, state, clock };
}


describe("tenant isolation", () => {
  it("does not leak cached values across tenants for the same key", () => {
    const svc = servicesAt();
    const jobA: JR = {
      id: "job_1",
      tenantId: "tenant-a",
      name: "A",
      priority: 3,
      status: "queued",
      payload: { secret: "a-secret" },
      createdAt: 0,
      updatedAt: 0,
    };
    const jobB: JR = {
      ...jobA,
      id: "job_2",
      tenantId: "tenant-b",
      name: "B",
      payload: { secret: "b-secret" },
    };

    const setA = handleCacheSet(
      {
        tenantId: "tenant-a",
        method: "POST",
        path: "/cache",
        body: { key: "shared", job: jobA },
      },
      svc,
    );
    assert.equal(setA.status, 200);

    const getB = handleCacheGet(
      {
        tenantId: "tenant-b",
        method: "GET",
        path: "/cache",
        body: { key: "shared" },
      },
      svc,
    );
    assert.equal(getB.status, 404, "tenant-b must not see tenant-a cache");

    const setB = handleCacheSet(
      {
        tenantId: "tenant-b",
        method: "POST",
        path: "/cache",
        body: { key: "shared", job: jobB },
      },
      svc,
    );
    assert.equal(setB.status, 200);

    const getA = handleCacheGet(
      {
        tenantId: "tenant-a",
        method: "GET",
        path: "/cache",
        body: { key: "shared" },
      },
      svc,
    );
    assert.equal(getA.status, 200);
    assert.equal((getA.body.job as JR).tenantId, "tenant-a");
    assert.equal((getA.body.job as JR).name, "A");

    const getB2 = handleCacheGet(
      {
        tenantId: "tenant-b",
        method: "GET",
        path: "/cache",
        body: { key: "shared" },
      },
      svc,
    );
    assert.equal(getB2.status, 200);
    assert.equal((getB2.body.job as JR).tenantId, "tenant-b");
  });

  it("rejects cache writes when job.tenantId mismatches request tenant", () => {
    const svc = servicesAt();
    const foreign: JR = {
      id: "job_x",
      tenantId: "other",
      name: "X",
      priority: 1,
      status: "queued",
      payload: {},
      createdAt: 0,
      updatedAt: 0,
    };
    const res = handleCacheSet(
      {
        tenantId: "tenant-a",
        method: "POST",
        path: "/cache",
        body: { key: "k", job: foreign },
      },
      svc,
    );
    assert.equal(res.status, 403);
  });
});
