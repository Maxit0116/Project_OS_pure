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


describe("cascade cancel propagation", () => {
  it("cancels children, aborts signals, and runs cleanup hooks", () => {
    const svc = servicesAt();
    const parent = svc.dag.add("parent");
    const child = svc.dag.add("child", ["parent"]);
    const grand = svc.dag.add("grand", ["child"]);
    let cleaned = 0;
    child.cleanup = () => {
      cleaned += 1;
    };
    grand.cleanup = () => {
      cleaned += 1;
    };

    wireParentCancel(svc.dag, "parent");
    const result = cancelSubtree(svc.dag, "parent");
    assert.ok(result.cancelled.includes("parent"));
    assert.ok(result.cancelled.includes("child"));
    assert.ok(result.cancelled.includes("grand"));
    assert.equal(parent.controller.signal.aborted, true);
    assert.equal(child.controller.signal.aborted, true);
    assert.equal(grand.controller.signal.aborted, true);
    assert.equal(cleaned, 2);
    assert.equal(child.status, "cancelled");
    assert.equal(grand.status, "cancelled");
  });

  it("API cancel endpoint cascades and status shows aborted children", () => {
    const svc = servicesAt();
    svc.dag.add("root");
    svc.dag.add("c1", ["root"]);
    svc.state.upsert({
      id: "root",
      tenantId: "t",
      name: "root",
      priority: 1,
      status: "running",
      payload: {},
      createdAt: 0,
      updatedAt: 0,
    });
    svc.state.upsert({
      id: "c1",
      tenantId: "t",
      name: "c1",
      priority: 1,
      status: "running",
      payload: {},
      createdAt: 0,
      updatedAt: 0,
      parentId: "root",
    });

    const cancel = handleCancel(
      {
        tenantId: "t",
        method: "POST",
        path: "/cancel",
        body: { jobId: "root" },
      },
      svc,
    );
    assert.equal(cancel.status, 200);
    assert.ok((cancel.body.cancelled as string[]).includes("c1"));

    const st = handleStatusGet(
      {
        tenantId: "t",
        method: "GET",
        path: "/status",
        body: { jobId: "c1" },
      },
      svc,
    );
    assert.equal(st.status, 200);
    assert.equal(st.body.status, "cancelled");
    assert.equal(st.body.aborted, true);
  });
});
