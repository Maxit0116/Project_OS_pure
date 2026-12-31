/**
 * Shared RuntimeVerifierSpec builders for the runtime-fullstack suite.
 * Used by verify-cli (grader) and suite regression tests.
 */

import type {
  RuntimeHttpAssertion,
  RuntimeParallelBurst,
  RuntimeVerifierSpec,
} from "../../../services/harness/runtime-verifier.js";

export const RUNTIME_FULLSTACK_TASK_IDS = [
  "runtime-fullstack-auth-middleware-order",
  "runtime-fullstack-pagination-cursor",
  "runtime-fullstack-graceful-error-json",
  "runtime-fullstack-sse-events",
  "runtime-fullstack-json-store-race",
  "runtime-fullstack-request-id-isolation",
] as const;

export type RuntimeFullstackTaskId = (typeof RUNTIME_FULLSTACK_TASK_IDS)[number];

export function isRuntimeFullstackTaskId(
  value: string,
): value is RuntimeFullstackTaskId {
  return (RUNTIME_FULLSTACK_TASK_IDS as readonly string[]).includes(value);
}

function authAssertions(): RuntimeHttpAssertion[] {
  return [
    {
      name: "health",
      method: "GET",
      path: "/health",
      expectStatus: 200,
      expectJsonSubset: { ok: true },
    },
    {
      name: "missing-tenant-401",
      method: "POST",
      path: "/api/items",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "secret" }),
      expectStatus: 401,
      expectJsonSubset: { code: "UNAUTHORIZED" },
    },
    {
      name: "invalid-tenant-403",
      method: "POST",
      path: "/api/items",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "evil",
      },
      body: JSON.stringify({ title: "secret" }),
      expectStatus: 403,
      expectJsonSubset: { code: "FORBIDDEN" },
    },
    {
      name: "valid-tenant-create",
      method: "POST",
      path: "/api/items",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "tenant-acme",
      },
      body: JSON.stringify({ title: "widget" }),
      expectStatus: 201,
      expectJsonSubset: { title: "widget", tenantId: "tenant-acme" },
    },
  ];
}

function paginationAssertions(): RuntimeHttpAssertion[] {
  return [
    {
      name: "health",
      method: "GET",
      path: "/health",
      expectStatus: 200,
      expectJsonSubset: { ok: true },
    },
    {
      name: "page-1",
      method: "GET",
      path: "/api/items?limit=3",
      expectStatus: 200,
      expectJsonSubset: {
        items: [
          { id: "item-01", name: "Item 01" },
          { id: "item-02", name: "Item 02" },
          { id: "item-03", name: "Item 03" },
        ],
        nextCursor: "item-03",
      },
    },
    {
      name: "page-2",
      method: "GET",
      path: "/api/items?limit=3&cursor=item-03",
      expectStatus: 200,
      expectJsonSubset: {
        items: [
          { id: "item-04", name: "Item 04" },
          { id: "item-05", name: "Item 05" },
          { id: "item-06", name: "Item 06" },
        ],
        nextCursor: "item-06",
      },
    },
  ];
}

function gracefulErrorAssertions(): RuntimeHttpAssertion[] {
  return [
    {
      name: "health-before",
      method: "GET",
      path: "/health",
      expectStatus: 200,
      expectJsonSubset: { ok: true },
    },
    {
      name: "invalid-json-400",
      method: "POST",
      path: "/api/orders",
      headers: { "content-type": "application/json" },
      body: "{not-json",
      expectStatus: 400,
      expectJsonSubset: { code: "BAD_JSON" },
    },
    {
      name: "missing-sku-400",
      method: "POST",
      path: "/api/orders",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ qty: 2 }),
      expectStatus: 400,
      expectJsonSubset: { code: "BAD_REQUEST" },
    },
    {
      name: "health-after-errors",
      method: "GET",
      path: "/health",
      expectStatus: 200,
      expectJsonSubset: { ok: true },
      timeoutMs: 3_000,
    },
    {
      name: "valid-order",
      method: "POST",
      path: "/api/orders",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sku: "sku-1", qty: 2 }),
      expectStatus: 201,
      expectJsonSubset: { sku: "sku-1", qty: 2 },
    },
  ];
}

function sseAssertions(): RuntimeHttpAssertion[] {
  return [
    {
      name: "health",
      method: "GET",
      path: "/health",
      expectStatus: 200,
      expectJsonSubset: { ok: true },
    },
    {
      name: "sse-stream",
      method: "GET",
      path: "/api/events",
      expectStatus: 200,
      expectHeaders: {
        "content-type": "text/event-stream; charset=utf-8",
      },
      expectBodyIncludes: "event: ready\ndata: {\"ok\":true}",
    },
    {
      name: "sse-tick-frame",
      method: "GET",
      path: "/api/events",
      expectStatus: 200,
      expectBodyIncludes: "event: tick\ndata: {\"n\":1}",
    },
    {
      name: "sse-done-frame",
      method: "GET",
      path: "/api/events",
      expectStatus: 200,
      expectBodyIncludes: "event: done\ndata: {\"ok\":true}",
    },
  ];
}

function jsonStoreSequentialAssertions(): RuntimeHttpAssertion[] {
  return [
    {
      name: "health",
      method: "GET",
      path: "/health",
      expectStatus: 200,
      expectJsonSubset: { ok: true },
    },
    {
      name: "reset",
      method: "POST",
      path: "/api/reset",
      expectStatus: 200,
      expectJsonSubset: { value: 0 },
    },
  ];
}

function jsonStoreBurst(): RuntimeParallelBurst {
  return {
    name: "concurrent-inc",
    count: 20,
    request: {
      method: "POST",
      path: "/api/inc",
      headers: { "content-type": "application/json" },
      body: "{}",
      expectStatus: 200,
    },
    followUp: [
      {
        name: "counter-after-burst",
        method: "GET",
        path: "/api/counter",
        expectStatus: 200,
        expectJsonSubset: { value: 20 },
      },
    ],
  };
}

function requestIdSequentialAssertions(): RuntimeHttpAssertion[] {
  return [
    {
      name: "health",
      method: "GET",
      path: "/health",
      expectStatus: 200,
      expectJsonSubset: { ok: true },
    },
  ];
}

function requestIdBurst(): RuntimeParallelBurst {
  const ids = [
    "req-alpha",
    "req-bravo",
    "req-charlie",
    "req-delta",
    "req-echo",
    "req-foxtrot",
    "req-golf",
    "req-hotel",
  ];
  return {
    name: "concurrent-echo",
    requests: ids.map((id) => ({
      name: `echo-${id}`,
      method: "POST",
      path: "/api/echo",
      headers: {
        "content-type": "application/json",
        "x-request-id": id,
      },
      body: JSON.stringify({ message: id }),
      expectStatus: 200,
      expectJsonSubset: { message: id, requestId: id },
      expectHeaders: { "x-request-id": id },
    })),
  };
}

/** Build a live-server verification spec for a workspace + task id. */
export function buildRuntimeFullstackSpec(
  taskId: RuntimeFullstackTaskId,
  workspaceDir: string,
): RuntimeVerifierSpec {
  let assertions: RuntimeHttpAssertion[];
  let parallelBurst: RuntimeParallelBurst | undefined;

  switch (taskId) {
    case "runtime-fullstack-auth-middleware-order":
      assertions = authAssertions();
      break;
    case "runtime-fullstack-pagination-cursor":
      assertions = paginationAssertions();
      break;
    case "runtime-fullstack-graceful-error-json":
      assertions = gracefulErrorAssertions();
      break;
    case "runtime-fullstack-sse-events":
      assertions = sseAssertions();
      break;
    case "runtime-fullstack-json-store-race":
      assertions = jsonStoreSequentialAssertions();
      parallelBurst = jsonStoreBurst();
      break;
    case "runtime-fullstack-request-id-isolation":
      assertions = requestIdSequentialAssertions();
      parallelBurst = requestIdBurst();
      break;
    default: {
      const _exhaustive: never = taskId;
      throw new Error(`Unknown runtime-fullstack task: ${_exhaustive}`);
    }
  }

  return {
    startCommand: "node server.mjs",
    cwd: workspaceDir,
    port: 0,
    readyCheck: {
      kind: "http",
      url: "http://127.0.0.1:${port}/health",
      pollIntervalMs: 40,
      readyTimeoutMs: 8_000,
    },
    httpAssertions: assertions,
    ...(parallelBurst ? { parallelBurst } : {}),
    totalTimeoutMs: 20_000,
  };
}
