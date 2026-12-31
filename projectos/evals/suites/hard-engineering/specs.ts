/**
 * Runtime verification spec for hard-eng-fullstack-sse-drain.
 */

import type {
  RuntimeHttpAssertion,
  RuntimeParallelBurst,
  RuntimeVerifierSpec,
} from "../../../services/harness/runtime-verifier.js";

export const HARD_ENG_FULLSTACK_TASK_ID = "hard-eng-fullstack-sse-drain" as const;

export function isHardEngFullstackTaskId(
  value: string,
): value is typeof HARD_ENG_FULLSTACK_TASK_ID {
  return value === HARD_ENG_FULLSTACK_TASK_ID;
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
      name: "page-2-exclusive",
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

function sseAssertions(): RuntimeHttpAssertion[] {
  return [
    {
      name: "sse-stream",
      method: "GET",
      path: "/api/events",
      expectStatus: 200,
      expectHeaders: { "content-type": "text/event-stream; charset=utf-8" },
      expectBodyIncludes: "event: ready\ndata: {\"ok\":true}",
    },
    {
      name: "sse-tick",
      method: "GET",
      path: "/api/events",
      expectStatus: 200,
      expectBodyIncludes: "event: tick\ndata: {\"n\":1}",
    },
    {
      name: "sse-done",
      method: "GET",
      path: "/api/events",
      expectStatus: 200,
      expectBodyIncludes: "event: done\ndata: {\"ok\":true}",
    },
  ];
}

function createBurst(): RuntimeParallelBurst {
  return {
    name: "concurrent-create",
    count: 15,
    request: {
      method: "POST",
      path: "/api/items",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "burst" }),
      expectStatus: 201,
    },
    followUp: [
      {
        name: "counter-after-burst",
        method: "GET",
        path: "/api/counter",
        expectStatus: 200,
        expectJsonSubset: { created: 15 },
      },
    ],
  };
}

export function buildHardEngFullstackSpec(workspaceDir: string): RuntimeVerifierSpec {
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
    httpAssertions: [...paginationAssertions(), ...sseAssertions()],
    parallelBurst: createBurst(),
    totalTimeoutMs: 30_000,
  };
}