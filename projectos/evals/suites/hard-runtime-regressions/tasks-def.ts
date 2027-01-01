import type { EvalTaskDefinition } from "../../types.js";
import {
  X5B_HARD_REGRESSION_EVAL_TASK_DEFINITIONS,
  X5B_HARD_REGRESSION_TASK_IDS,
} from "../x5b-hard-regressions/tasks-def.js";

export const HARD_RUNTIME_REGRESSION_SUITE_ID =
  "hard-runtime-regressions" as const;

const TS_TEST_CMD = {
  command: "node",
  args: ["--experimental-strip-types", "--test", "test.ts"],
  kind: "test" as const,
  timeoutMs: 60_000,
};

const TS_TSC_CMD = {
  command: "tsc",
  args: ["--noEmit", "-p", "."],
  kind: "typecheck" as const,
  timeoutMs: 45_000,
};

export const HARD_RUNTIME_NEW_TASK_IDS = [
  "hard-runtime-http-graceful-shutdown",
  "hard-runtime-circular-esm-exports",
  "hard-runtime-jsonstore-batch-rollback",
  "hard-runtime-ratelimit-worker-pool",
] as const;

export const HARD_RUNTIME_REGRESSION_TASK_IDS = [
  ...X5B_HARD_REGRESSION_TASK_IDS,
  ...HARD_RUNTIME_NEW_TASK_IDS,
] as const;

/** Four new X7-B live-runnable multi-file/runtime fixtures. */
export const HARD_RUNTIME_NEW_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "hard-runtime-http-graceful-shutdown",
      name: "HTTP graceful shutdown + in-flight request drain",
      category: "bugfix",
      suites: ["hard-runtime-regressions"],
      prompt:
        "The HTTP server stops accepting after close() but drain() returns " +
        "while in-flight requests still run, and client abort is ignored. " +
        "Fix handle/close/drain so shutdown waits for in-flight work, abort " +
        "cancels producers cleanly, and no orphan work remains. Behavioral grading.",
      grading: {
        mustTouchPaths: ["src/server.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-runtime-circular-esm-exports",
      name: "Circular TypeScript ESM barrel + export fix",
      category: "bugfix",
      suites: ["hard-runtime-regressions"],
      prompt:
        "User and order modules import factories through the public barrel, " +
        "creating a circular ESM init / factory recursion, and order totals " +
        "are typed incorrectly under strict ESM. Break the cycle with port " +
        "contracts + a registry composer while keeping barrel exports stable. " +
        "Grading is behavioral (node --test + tsc --noEmit).",
      grading: {
        mustTouchPaths: ["src/user.ts", "src/order.ts", "src/registry.ts", "src/index.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-runtime-jsonstore-batch-rollback",
      name: "Transactional JSON-store rollback on mid-batch crash",
      category: "bugfix",
      suites: ["hard-runtime-regressions"],
      prompt:
        "The JSON store applies batch ops immediately, so a mid-batch crash " +
        "leaves partial writes, and retrying the same batchId double-applies. " +
        "Make batches atomic (stage then commit), roll back on crash, and " +
        "treat completed batchIds as idempotent. Behavioral grading only.",
      grading: {
        mustTouchPaths: ["src/store.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 20,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-runtime-ratelimit-worker-pool",
      name: "Rate-limited worker pool with backpressure + abort",
      category: "bugfix",
      suites: ["hard-runtime-regressions"],
      prompt:
        "The worker pool overshoots concurrency, ignores AbortSignal, skips " +
        "rate limiting, and drain() resolves immediately. Fix concurrency, " +
        "rolling-window rate limit, abort for queued/running work, and drain " +
        "waiting for in-flight completion. Behavioral grading.",
      grading: {
        mustTouchPaths: ["src/pool.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
  ];

/**
 * Live-runnable 8-task suite: 4 gold-verified X5-B regressions + 4 new
 * multi-file/runtime fixtures (expands the live benchmark 32 → 40).
 */
export const HARD_RUNTIME_REGRESSION_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    ...X5B_HARD_REGRESSION_EVAL_TASK_DEFINITIONS,
    ...HARD_RUNTIME_NEW_EVAL_TASK_DEFINITIONS,
  ];
