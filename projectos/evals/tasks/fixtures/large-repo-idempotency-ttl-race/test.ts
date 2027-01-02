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


describe("idempotency coalescing + TTL + error non-caching", () => {
  it("coalesces concurrent duplicate producers into one execution", async () => {
    const svc = servicesAt();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });

    const producer = async (): Promise<JR> => {
      calls += 1;
      await gate;
      return {
        id: "job_1",
        tenantId: "t1",
        name: "n",
        priority: 2,
        status: "queued",
        payload: {},
        createdAt: 0,
        updatedAt: 0,
      };
    };

    const p1 = svc.idempotency.run("t1", "k", producer);
    const p2 = svc.idempotency.run("t1", "k", producer);
    await Promise.resolve();
    assert.equal(calls, 1);
    release();
    const [a, b] = await Promise.all([p1, p2]);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal(calls, 1);
  });

  it("does not reuse cached errors and expires completed results by TTL", async () => {
    const svc = servicesAt();
    let phase = 0;
    const r1 = await svc.idempotency.run("t1", "err-key", async () => {
      phase += 1;
      throw new Error("boom");
    });
    assert.equal(r1.ok, false);

    const r2 = await svc.idempotency.run("t1", "err-key", async () => {
      phase += 1;
      return {
        id: "job_ok",
        tenantId: "t1",
        name: "ok",
        priority: 1,
        status: "queued",
        payload: {},
        createdAt: 0,
        updatedAt: 0,
      };
    });
    assert.equal(r2.ok, true);
    assert.equal(phase, 2);

    svc.clock.advance(2_000); // past ttlMs=1000
    let reloads = 0;
    const r3 = await svc.idempotency.run("t1", "err-key", async () => {
      reloads += 1;
      return {
        id: "job_ok2",
        tenantId: "t1",
        name: "ok2",
        priority: 1,
        status: "queued",
        payload: {},
        createdAt: 0,
        updatedAt: 0,
      };
    });
    assert.equal(r3.ok, true);
    assert.equal(reloads, 1);
  });

  it("API idempotency middleware returns a single job for parallel creates", async () => {
    const svc = servicesAt();
    let builds = 0;
    const mk = async (): Promise<JR> => {
      builds += 1;
      await new Promise((r) => setTimeout(r, 5));
      return {
        id: "job_api",
        tenantId: "t1",
        name: "api",
        priority: 4,
        status: "queued",
        payload: {},
        createdAt: 0,
        updatedAt: 0,
      };
    };
    const req = {
      tenantId: "t1",
      method: "POST" as const,
      path: "/jobs",
      body: {},
    };
    const [x, y] = await Promise.all([
      withIdempotency(req, svc, "same", mk),
      withIdempotency(req, svc, "same", mk),
    ]);
    assert.equal(x.status, 200);
    assert.equal(y.status, 200);
    assert.equal(builds, 1);
  });
});
