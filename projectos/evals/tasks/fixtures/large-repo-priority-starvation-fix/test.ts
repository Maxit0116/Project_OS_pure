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


describe("priority aging / anti-starvation", () => {
  it("eventually dispatches a low-priority job ahead of a newer high-priority job", () => {
    const svc = servicesAt();
    svc.dispatcher.submit("low", 0);
    svc.clock.advance(900); // enough aging to surpass priority 5
    svc.dispatcher.submit("high", 5);

    const first = svc.dispatcher.takeNext();
    assert.ok(first);
    assert.equal(first.id, "low");
    assert.ok(first.effectivePriority > first.priority);

    const m = svc.dispatcher.metrics();
    assert.ok(m.agedBoosts >= 1);
    assert.ok(m.starvedPrevented >= 1);
  });

  it("exposes aging metrics via API and CLI", () => {
    const svc = servicesAt();
    svc.dispatcher.submit("low", 0);
    svc.clock.advance(900);
    svc.dispatcher.submit("high", 5);
    svc.dispatcher.takeNext();

    const api = handleMetrics(
      { tenantId: "t", method: "GET", path: "/metrics" },
      svc,
    );
    assert.equal(api.status, 200);
    assert.ok((api.body.agedBoosts as number) >= 1);
    assert.ok((api.body.starvedPrevented as number) >= 1);

    const cli = reportMetrics(svc.dispatcher);
    assert.equal(cli.ok, true);
    assert.ok((cli.data?.agedBoosts as number) >= 1);
    assert.match(cli.output, /agedBoosts/);
  });
});
