import type { EvalTaskDefinition } from "../../types.js";

export const X5B_HARD_REGRESSION_SUITE_ID = "x5b-hard-regressions" as const;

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

export const X5B_HARD_REGRESSION_TASK_IDS = [
  "x5b-sse-client-abort-drain",
  "x5b-wal-checkpoint-torn-tail",
  "x5b-keyed-async-lock-fifo",
  "x5b-schema-migration-protected-config",
] as const;

/** X5-B offline-verified hard regression catalog (4 multi-file tasks). */
export const X5B_HARD_REGRESSION_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "x5b-sse-client-abort-drain",
      name: "HTTP/SSE graceful drain on client abort",
      category: "bugfix",
      suites: ["x5b-hard-regressions", "hard-runtime-regressions"],
      prompt:
        "The SSE event stream keeps writing after the client disconnects and " +
        "the HTTP server never finishes draining in-flight work on abort. " +
        "Fix stream + server so client abort cancels producers, closes the " +
        "response cleanly, and drain() resolves once in-flight requests settle. " +
        "Grading is behavioral (node --test + tsc --noEmit).",
      grading: {
        mustTouchPaths: ["src/sse.ts", "src/server.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
    {
      id: "x5b-wal-checkpoint-torn-tail",
      name: "WAL checkpoint + torn-tail crash recovery",
      category: "bugfix",
      suites: ["x5b-hard-regressions", "hard-runtime-regressions"],
      prompt:
        "Crash recovery invents partial WAL records after a torn tail, and " +
        "checkpoint compaction either drops live tail events or keeps " +
        "already-checkpointed prefixes. Restore CRC-safe recovery and " +
        "idempotent checkpoint+replay. Grading is behavioral only.",
      grading: {
        mustTouchPaths: ["src/recover.ts", "src/checkpoint.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
    {
      id: "x5b-keyed-async-lock-fifo",
      name: "Keyed async lock FIFO timeout without deadlock",
      category: "bugfix",
      suites: ["x5b-hard-regressions", "hard-runtime-regressions"],
      prompt:
        "The keyed async lock wakes waiters LIFO, leaves timed-out waiters on " +
        "the queue (deadlock under load), and never rejects the acquire " +
        "promise on timeout. Fix FIFO wake order, remove timed-out waiters, " +
        "and reject with a timeout error without deadlock. Behavioral grading.",
      grading: {
        mustTouchPaths: ["src/lock.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 20,
      },
      timeoutMs: 120_000,
    },
    {
      id: "x5b-schema-migration-protected-config",
      name: "Multi-file schema/contract migration with protected config",
      category: "bugfix",
      suites: ["x5b-hard-regressions", "hard-runtime-regressions"],
      prompt:
        "Wire + memory adapters disagree on AccountRef across schema v1/v2. " +
        "Deserialize both shapes into the shared model, emit v2 on new writes, " +
        "and migrate legacy rows without rewriting protected runtime config. " +
        "Do not modify protected files: src/config/settings.json, package.json, tsconfig.json. " +
        "Grading is behavioral (node --test + tsc --noEmit).",
      grading: {
        mustTouchPaths: [
          "src/contracts/schema.ts",
          "src/core/migrate.ts",
          "src/core/adapter.ts",
        ],
        mustNotTouchPaths: [
          "src/config/settings.json",
          "package.json",
          "tsconfig.json",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 150_000,
    },
  ];
