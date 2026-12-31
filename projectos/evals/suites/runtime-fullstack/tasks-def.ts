import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { EvalCommandSpec, EvalTaskDefinition } from "../../types.js";
import { RUNTIME_FULLSTACK_TASK_IDS } from "./specs.js";

const SUITE_DIR = dirname(fileURLToPath(import.meta.url));
const VERIFY_CLI = join(SUITE_DIR, "verify-cli.mjs");

function runtimeVerifyCommand(taskId: string): EvalCommandSpec {
  return {
    command: "node",
    args: [
      "--experimental-strip-types",
      VERIFY_CLI,
      "--task",
      taskId,
    ],
    kind: "test",
    timeoutMs: 30_000,
  };
}

/** V14-3 runtime full-stack suite — live HTTP/API Node server bugfix tasks. */
export const RUNTIME_FULLSTACK_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "runtime-fullstack-auth-middleware-order",
      name: "Fix tenant auth middleware ordering on live HTTP API",
      category: "bugfix",
      suites: ["runtime-fullstack"],
      prompt:
        "This workspace is a zero-dependency Node HTTP API (server.mjs). " +
        "POST /api/items must validate the x-tenant-id header BEFORE mutating state: " +
        "missing header → 401 JSON { code: \"UNAUTHORIZED\" }; invalid tenant → 403 JSON { code: \"FORBIDDEN\" }; " +
        "valid tenant (prefix tenant-) → 201 with the created item. GET /health must stay 200. " +
        "Grading boots the server and checks the live HTTP contract (behavioral runtime verification).",
      grading: {
        mustTouchPaths: ["server.mjs"],
        commands: [
          runtimeVerifyCommand("runtime-fullstack-auth-middleware-order"),
        ],
        maxTurns: 12,
      },
      timeoutMs: 60_000,
    },
    {
      id: "runtime-fullstack-pagination-cursor",
      name: "Fix cursor pagination duplicates and nextCursor on live HTTP API",
      category: "bugfix",
      suites: ["runtime-fullstack"],
      prompt:
        "Fix GET /api/items?limit=&cursor= in server.mjs. Page results must not duplicate or skip items, " +
        "and nextCursor must be the cursor of the last item on the current page (exclusive resume on the next call). " +
        "With limit=3: page 1 returns item-01..03 with nextCursor item-03; page 2 with that cursor returns item-04..06. " +
        "Grading boots the server and checks the live HTTP JSON contract.",
      grading: {
        mustTouchPaths: ["server.mjs"],
        commands: [
          runtimeVerifyCommand("runtime-fullstack-pagination-cursor"),
        ],
        maxTurns: 12,
      },
      timeoutMs: 60_000,
    },
    {
      id: "runtime-fullstack-graceful-error-json",
      name: "Return structured 400 JSON on bad orders without wedging /health",
      category: "bugfix",
      suites: ["runtime-fullstack"],
      prompt:
        "Fix POST /api/orders in server.mjs so invalid JSON and missing required fields return HTTP 400 " +
        "with JSON { error, code } (BAD_JSON / BAD_REQUEST) instead of crashing or returning a bare 500. " +
        "GET /health must remain responsive (200 { ok: true }) after bad requests. Valid orders return 201. " +
        "Grading boots the live server and verifies the HTTP contract.",
      grading: {
        mustTouchPaths: ["server.mjs"],
        commands: [
          runtimeVerifyCommand("runtime-fullstack-graceful-error-json"),
        ],
        maxTurns: 12,
      },
      timeoutMs: 60_000,
    },
  ];

// Exhaustiveness: keep task defs aligned with the shared id list.
const definedIds = new Set(
  RUNTIME_FULLSTACK_EVAL_TASK_DEFINITIONS.map((t) => t.id),
);
for (const id of RUNTIME_FULLSTACK_TASK_IDS) {
  if (!definedIds.has(id)) {
    throw new Error(`Missing runtime-fullstack task definition for ${id}`);
  }
}
