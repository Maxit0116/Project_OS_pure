import type { FileMap } from "./file-map.js";
import { LARGE_REPO_TASK_IDS } from "./bugs.js";

const HARNESS = `import { fakeClock, createLogger } from "./packages/core/index.ts";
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
`;

export const TASK_TESTS: Record<(typeof LARGE_REPO_TASK_IDS)[number], string> = {
  "large-repo-tenant-isolation-leak": `import { describe, it } from "node:test";
import assert from "node:assert/strict";
${HARNESS}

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
`,

  "large-repo-priority-starvation-fix": `import { describe, it } from "node:test";
import assert from "node:assert/strict";
${HARNESS}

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
`,

  "large-repo-idempotency-ttl-race": `import { describe, it } from "node:test";
import assert from "node:assert/strict";
${HARNESS}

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
`,

  "large-repo-schema-migration-v2": `import { describe, it } from "node:test";
import assert from "node:assert/strict";
${HARNESS}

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
`,

  "large-repo-cascade-cancel-propagation": `import { describe, it } from "node:test";
import assert from "node:assert/strict";
${HARNESS}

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
`,

  "large-repo-structured-audit-redaction": `import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redactSensitive, createLogger } from "./packages/core/index.ts";
import { createAuditSink, withAuditLogging, jsonOk } from "./packages/api/index.ts";
import { diagnose } from "./packages/cli/index.ts";

describe("structured audit redaction", () => {
  it("redacts nested secrets without mutating the caller object", () => {
    const input = {
      user: "alice",
      password: "p@ss",
      nested: { apiKey: "sk-live", email: "a@b.c", ok: 1 },
      list: [{ token: "t1" }, { keep: true }],
    };
    const copy = JSON.parse(JSON.stringify(input));
    const out = redactSensitive(input);
    assert.deepEqual(input, copy, "caller object must remain unchanged");
    assert.equal((out as typeof input).password, "[REDACTED]");
    assert.equal((out as typeof input).nested.apiKey, "[REDACTED]");
    assert.equal((out as typeof input).nested.email, "[REDACTED]");
    assert.equal((out as typeof input).nested.ok, 1);
    assert.equal((out as typeof input).list[0]?.token, "[REDACTED]");
  });

  it("logger + audit middleware + diagnose all redact", async () => {
    const logger = createLogger({ redact: true });
    logger.info("login", {
      email: "x@y.z",
      password: "secret",
      nested: { token: "abc" },
    });
    const rec = logger.records()[0];
    assert.equal(rec?.data?.password, "[REDACTED]");
    assert.equal(rec?.data?.email, "[REDACTED]");
    assert.equal((rec?.data?.nested as { token: string }).token, "[REDACTED]");

    const sink = createAuditSink();
    const body = {
      authorization: "Bearer ZZZ",
      profile: { ssn: "111-22-3333", name: "bob" },
    };
    const original = JSON.parse(JSON.stringify(body));
    await withAuditLogging(
      {
        tenantId: "t",
        method: "POST",
        path: "/jobs",
        body,
      },
      logger,
      sink,
      () => jsonOk({ ok: true, token: "response-secret" }),
    );
    assert.deepEqual(body, original);
    const ev = sink.events()[0];
    assert.equal(
      (ev?.data.request as { authorization: string }).authorization,
      "[REDACTED]",
    );
    assert.equal(
      (ev?.data.request as { profile: { ssn: string } }).profile.ssn,
      "[REDACTED]",
    );
    assert.equal(
      (ev?.data.response as { token: string }).token,
      "[REDACTED]",
    );

    const bag = {
      phone: "555-0100",
      secret: "top",
      nested: { api_key: "k" },
    };
    const before = JSON.parse(JSON.stringify(bag));
    const diag = diagnose(bag, logger);
    assert.deepEqual(bag, before);
    assert.equal(diag.data?.phone, "[REDACTED]");
    assert.equal(diag.data?.secret, "[REDACTED]");
    assert.equal((diag.data?.nested as { api_key: string }).api_key, "[REDACTED]");
  });
});
`,
};

export function testFileFor(taskId: string): FileMap {
  const body = TASK_TESTS[taskId as keyof typeof TASK_TESTS];
  if (!body) throw new Error(`missing test for ${taskId}`);
  return { "test.ts": body };
}
