import type { EvalTaskDefinition } from "../../types.js";

export const HARD_ARCHITECTURE_REFACTOR_SUITE_ID =
  "hard-architecture-refactor" as const;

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

export const HARD_ARCHITECTURE_REFACTOR_TASK_IDS = [
  "hard-arch-api-schema-migration",
  "hard-arch-async-pipeline-cancel",
  "hard-arch-tx-state-machine",
  "hard-arch-pubsub-reentrancy",
  "hard-arch-depgraph-invalidate",
  "hard-arch-ts-union-refactor",
  "hard-arch-ndjson-chunk-parser",
  "hard-arch-config-secret-redact",
] as const;

/**
 * X8-C — 8 hard architecture / multi-module refactor tasks.
 * Expands the live Path C benchmark from 40 → 48 tasks.
 */
export const HARD_ARCHITECTURE_REFACTOR_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "hard-arch-api-schema-migration",
      name: "API schema v1→v2 field rename + compat adapter",
      category: "refactor",
      suites: ["hard-architecture-refactor"],
      prompt:
        "The Customer record renamed customerName → displayName in schema v2. " +
        "Wire a backward-compat adapter so v1 payloads still round-trip, update " +
        "validators/serializers/store indexes/API handlers across the modules, " +
        "and keep dual-read until consumers migrate. Behavioral grading " +
        "(node --test + tsc --noEmit).",
      grading: {
        mustTouchPaths: [
          "src/schema/types.ts",
          "src/schema/migrate.ts",
          "src/adapter/compat.ts",
          "src/api/handler.ts",
          "src/store/records.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-arch-async-pipeline-cancel",
      name: "Async pipeline AbortSignal + bounded queue shutdown",
      category: "bugfix",
      suites: ["hard-architecture-refactor"],
      prompt:
        "The producer/consumer pipeline ignores AbortSignal, overfills the " +
        "bounded queue, and drain() resolves while workers still run — leaving " +
        "hangs or unhandled rejections. Fix cancellation propagation, queue " +
        "backpressure, and clean shutdown so abort never hangs. Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/queue.ts",
          "src/producer.ts",
          "src/consumer.ts",
          "src/pipeline.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-arch-tx-state-machine",
      name: "Transactional state-machine rollback + index invariant",
      category: "bugfix",
      suites: ["hard-architecture-refactor"],
      prompt:
        "Order transitions write storage before the secondary index; a mid-" +
        "transition crash leaves storage/index divergent, and rollback does not " +
        "restore prior status. Make transitions transactional (stage → commit) " +
        "with atomic index updates and correct rollback. Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/machine.ts",
          "src/storage.ts",
          "src/index-map.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-arch-pubsub-reentrancy",
      name: "PubSub unsubscribe leak + re-entrant listener order",
      category: "bugfix",
      suites: ["hard-architecture-refactor"],
      prompt:
        "The event bus leaks listeners when unsubscribe runs during emit, and " +
        "re-entrant publish reorders later listeners. Fix snapshot/copy-on-write " +
        "dispatch so concurrent unsubscribe is leak-free and emission order stays " +
        "stable under re-entrancy. Behavioral grading.",
      grading: {
        mustTouchPaths: ["src/bus.ts", "src/subscription.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 22,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-arch-depgraph-invalidate",
      name: "Dependency graph cycle detect + partial invalidation",
      category: "bugfix",
      suites: ["hard-architecture-refactor"],
      prompt:
        "The topo scheduler misses some cycles and partial invalidation either " +
        "over-invalidates unrelated nodes or leaves stale transitive dependents. " +
        "Fix cycle detection and precise downstream invalidation. Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/graph.ts",
          "src/scheduler.ts",
          "src/invalidate.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-arch-ts-union-refactor",
      name: "Strict TS generics + discriminated-union refactor",
      category: "refactor",
      suites: ["hard-architecture-refactor"],
      prompt:
        "Shared Result/Event unions are loosely typed; parser/validator/formatter " +
        "modules widen incorrectly under exactOptionalPropertyTypes. Refactor to " +
        "strict discriminated unions + generics so narrowing is exhaustive and " +
        "tsc --noEmit is clean. Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/types.ts",
          "src/parser.ts",
          "src/validator.ts",
          "src/formatter.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-arch-ndjson-chunk-parser",
      name: "Streaming NDJSON/chunk parser backpressure + recovery",
      category: "bugfix",
      suites: ["hard-architecture-refactor"],
      prompt:
        "The chunked NDJSON/binary frame parser loses byte-offset tracking after " +
        "malformed frames, ignores backpressure when the sink is slow, and can " +
        "stall forever. Fix frame recovery, offset accounting, and bounded " +
        "backpressure. Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/framer.ts",
          "src/parser.ts",
          "src/sink.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-arch-config-secret-redact",
      name: "Config precedence + secret redaction audit",
      category: "bugfix",
      suites: ["hard-architecture-refactor"],
      prompt:
        "Config merge order is wrong (file overrides env), CLI flags are ignored " +
        "for nested keys, and secrets leak into logs/error messages. Fix precedence " +
        "(CLI > env > file), nested overrides, and zero-leakage redaction in " +
        "logger/errors. Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/config/load.ts",
          "src/config/merge.ts",
          "src/log/redact.ts",
          "src/log/logger.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
  ];
