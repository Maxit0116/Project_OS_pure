import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { EvalCommandSpec, EvalTaskDefinition } from "../../types.js";

const SUITE_DIR = dirname(fileURLToPath(import.meta.url));
const VERIFY_CLI = join(SUITE_DIR, "verify-cli.ts");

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

function hardEngVerifyCommand(taskId: string): EvalCommandSpec {
  return {
    command: "node",
    args: ["--experimental-strip-types", VERIFY_CLI, "--task", taskId],
    kind: "test",
    timeoutMs: 45_000,
  };
}

/** V17 tier-2 hard-engineering suite — six multi-module tasks. */
export const HARD_ENGINEERING_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "hard-eng-contract-migration",
      name: "Cross-package account reference contract migration",
      category: "bugfix",
      suites: ["hard-engineering"],
      prompt:
        "Integrations still disagree on how an account reference is represented on the wire and in memory. " +
        "Clients expect v1 payloads with a bare user id and v2 payloads with accountId plus realm to both " +
        "deserialize into the shared AccountRef model; new writes must emit v2 only. Lookup and adapter " +
        "layers must compare full account identity (including realm), not legacy string shortcuts. " +
        "Grading is behavioral: node --test and tsc --noEmit only.",
      grading: {
        mustTouchPaths: [
          "src/contracts/serde.ts",
          "src/core/match.ts",
          "src/adapter/wire.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 150_000,
    },
    {
      id: "hard-eng-job-dispatcher",
      name: "Rate-limited priority job dispatcher (see SPEC.md)",
      category: "feature",
      suites: ["hard-engineering"],
      prompt:
        "Implement the job dispatcher package to satisfy SPEC.md. Workers need priority ordering, token-bucket " +
        "rate limiting, cooperative cancellation via AbortSignal, idempotency coalescing for in-flight and " +
        "recently completed keys, and a drain() that waits for active work without accepting new jobs. " +
        "Grading is behavioral against SPEC.md (node --test and tsc --noEmit).",
      grading: {
        minChangedPaths: 1,
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 32,
      },
      timeoutMs: 180_000,
    },
    {
      id: "hard-eng-txn-rollback",
      name: "Multi-module transfer coordinator with atomic rollback",
      category: "bugfix",
      suites: ["hard-engineering"],
      prompt:
        "Ledger transfers intermittently leave balances wrong after a failed second leg or a retried request. " +
        "The coordinator, storage layer, and retry helper must apply paired debit/credit atomically, roll back " +
        "partial work on failure, and make retries safe when the same transfer id is seen again. " +
        "Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/coordinator.ts",
          "src/storage.ts",
          "src/retry.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 150_000,
    },
    {
      id: "hard-eng-indirect-rootcause",
      name: "Intermittent tenant lookup stale data (indirect root cause)",
      category: "bugfix",
      suites: ["hard-engineering"],
      prompt:
        "Tenant lookup returns the wrong row or stale data depending on time zone and cache warmth. " +
        "Symptoms show up in the public service API but the bug is not fixed by editing only the service " +
        "entrypoint — key normalization and cache identity must align across layers. " +
        "Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/normalize.ts",
          "src/store.ts",
          "src/service.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 150_000,
    },
    {
      id: "hard-eng-event-compaction",
      name: "Event stream compaction with consistent projections",
      category: "bugfix",
      suites: ["hard-engineering"],
      prompt:
        "After compaction, replays and read models disagree: events appear out of order, snapshots skip " +
        "tail events, and projections read stale balances. Restore ordered replay from snapshot plus tail " +
        "and keep projection queries consistent with the latest compacted state. " +
        "Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/replay.ts",
          "src/checkpoint.ts",
          "src/projection.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 150_000,
    },
    {
      id: "hard-eng-fullstack-sse-drain",
      name: "HTTP API with cursor pages, SSE, races, and graceful SIGTERM drain",
      category: "bugfix",
      suites: ["hard-engineering"],
      prompt:
        "This workspace is a zero-dependency Node HTTP server (server.mjs). " +
        "Fix cursor pagination (exclusive resume), concurrent item creation without duplicates or gaps, " +
        "SSE event streaming on GET /api/events with proper frames, and graceful shutdown on SIGTERM: " +
        "stop accepting new requests, finish in-flight work, reject new work with 503 while draining. " +
        "Preserve exact existing payload shapes: GET /health must remain {\"ok\":true} " +
        "(no extra keys such as \"ts\"); SSE must emit exactly " +
        "event: ready\\ndata: {\"ok\":true} then event: tick\\ndata: {\"n\":1} then " +
        "event: done\\ndata: {\"ok\":true} — do not invent additional JSON fields. " +
        "Grading boots the live server and verifies HTTP, SSE, concurrency, and drain behavior.",
      grading: {
        mustTouchPaths: ["server.mjs"],
        commands: [hardEngVerifyCommand("hard-eng-fullstack-sse-drain")],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
  ];