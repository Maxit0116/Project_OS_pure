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


describe("schema v1 → v2 migration", () => {
  it("state store loads legacy v1 payloads into v2 job records", () => {
    const svc = servicesAt();
    const v1 = {
      version: 1 as const,
      jobs: [
        {
          id: "j1",
          tenant: "acme",
          name: "legacy",
          priority: 3,
          status: "queued",
          payload: { n: 1 },
          createdAt: 10,
          updatedAt: 11,
        },
      ],
    };
    const loaded = svc.state.load(v1);
    assert.equal(loaded.version, 2);
    assert.equal(loaded.jobs.length, 1);
    assert.equal(loaded.jobs[0]?.tenantId, "acme");
    assert.equal(loaded.jobs[0]?.name, "legacy");
  });

  it("CLI import accepts v1 and v2", () => {
    const svc = servicesAt();
    const v1 = {
      version: 1,
      jobs: [
        {
          id: "j2",
          tenant: "beta",
          name: "from-cli",
          priority: 2,
          status: "succeeded",
          payload: {},
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    };
    const res = importJobs(v1, svc.state, svc.clock);
    assert.equal(res.ok, true);
    assert.equal(res.data?.version, 2);
    assert.equal(svc.state.list()[0]?.tenantId, "beta");

    const v2 = {
      version: 2,
      exportedAt: 99,
      jobs: [
        {
          id: "j3",
          tenantId: "gamma",
          name: "native",
          priority: 1,
          status: "queued",
          payload: {},
          createdAt: 3,
          updatedAt: 4,
        },
      ],
    };
    const res2 = importJobs(v2, svc.state, svc.clock);
    assert.equal(res2.ok, true);
    assert.equal(svc.state.list()[0]?.tenantId, "gamma");
  });
});
