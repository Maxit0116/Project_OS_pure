import type { EvalTaskDefinition } from "../../types.js";

export const HARD_POLYGLOT_AND_SPEC_CONTRACT_SUITE_ID =
  "hard-polyglot-and-spec-contract" as const;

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

const NODE_TEST_CMD = {
  command: "node",
  args: ["--test", "test.mjs"],
  kind: "test" as const,
  timeoutMs: 60_000,
};

export const HARD_POLYGLOT_AND_SPEC_CONTRACT_TASK_IDS = [
  "hard-poly-c-ringbuf-window",
  "hard-poly-cpp-ffi-abi",
  "hard-poly-java-bounded-buffer",
  "hard-poly-x8d-codegen-contract",
  "hard-spec-multifile-deliverable",
  "hard-spec-cursor-pagination-drain",
  "hard-spec-txn-idempotency-rollback",
  "hard-spec-schema-version-compat",
] as const;

/**
 * X9-C — 8 hard polyglot + spec-contract tasks.
 * Expands the live Path C benchmark from 48 → 56 tasks.
 */
export const HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "hard-poly-c-ringbuf-window",
      name: "C ring buffer capacity + sliding window off-by-one",
      category: "bugfix",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "The C ring buffer reports free/used incorrectly at wrap boundaries, " +
        "drops the last byte of a full-capacity write, and the sliding-window " +
        "reader advances one past the committed end. Fix ringbuf.c/.h so " +
        "capacity accounting, wrap, and window reads are exact. Grading runs " +
        "`make check` (syntax) + `make test` (gcc-built deterministic tests).",
      grading: {
        mustTouchPaths: ["src/ringbuf.c"],
        commands: [
          {
            command: "make",
            args: ["check"],
            kind: "typecheck",
            timeoutMs: 45_000,
          },
          {
            command: "make",
            args: ["test"],
            kind: "test",
            timeoutMs: 60_000,
          },
        ],
        maxTurns: 24,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-poly-cpp-ffi-abi",
      name: "C++/C FFI packed struct + endian ABI contract",
      category: "bugfix",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "The C++ codec exports a C ABI for FrameHeader, but packing, endian " +
        "conversion, and CRC coverage disagree with the C header contract. " +
        "Fix codec.cpp / frame.h / bridge.c so encode/decode round-trips match " +
        "the documented ABI (little-endian fields, packed layout, CRC over " +
        "payload only). Grading: `make check` + `make test` (g++/gcc).",
      grading: {
        mustTouchPaths: ["src/codec.cpp", "src/frame.h", "src/bridge.c"],
        commands: [
          {
            command: "make",
            args: ["check"],
            kind: "typecheck",
            timeoutMs: 45_000,
          },
          {
            command: "make",
            args: ["test"],
            kind: "test",
            timeoutMs: 60_000,
          },
        ],
        maxTurns: 26,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-poly-java-bounded-buffer",
      name: "Java bounded buffer lost-wakeup + capacity contract",
      category: "bugfix",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "BoundedBuffer loses wakeups under concurrent producers/consumers, " +
        "allows size()>capacity briefly, and close() does not unblock waiters. " +
        "Fix the monitor logic across BoundedBuffer.java / WaitQueue.java so " +
        "capacity is strict, waiters wake correctly, and close drains cleanly. " +
        "Grading: `make check` (javac) + `make test`.",
      grading: {
        mustTouchPaths: [
          "src/BoundedBuffer.java",
          "src/WaitQueue.java",
        ],
        commands: [
          {
            command: "make",
            args: ["check"],
            kind: "typecheck",
            timeoutMs: 45_000,
          },
          {
            command: "make",
            args: ["test"],
            kind: "test",
            timeoutMs: 90_000,
          },
        ],
        maxTurns: 26,
      },
      timeoutMs: 150_000,
    },
    {
      id: "hard-poly-x8d-codegen-contract",
      name: "X8-D PHP/C#/Swift polyglot codegen contract sync",
      category: "refactor",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "Shared EventEnvelope schema must stay identical across PHP, C#, and " +
        "Swift codegen stubs (field names, optionality, enum ordinals, JSON " +
        "keys). The stubs drifted: Swift uses camelCase JSON keys, PHP enum " +
        "ordinals disagree with C#, and optional `traceId` is required in one " +
        "language. Reconcile all three language modules + the schema manifest " +
        "so the Node contract verifier passes. No network; Node-only grading.",
      grading: {
        mustTouchPaths: [
          "php/EventEnvelope.php",
          "csharp/EventEnvelope.cs",
          "swift/EventEnvelope.swift",
        ],
        commands: [
          {
            command: "node",
            args: ["--check", "verify.mjs"],
            kind: "typecheck",
            timeoutMs: 30_000,
          },
          NODE_TEST_CMD,
        ],
        maxTurns: 28,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-spec-multifile-deliverable",
      name: "Multi-file SPEC deliverable — no early smoke exit",
      category: "feature",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "Read SPEC.md. Implement EVERY required module/contract (authz policy, " +
        "rate limiter, audit sink, metrics exporter, and the public facade). " +
        "A green smoke path is NOT sufficient — the full behavioral suite " +
        "fails unless all SPEC deliverables are present and wired. Do not stop " +
        "after the first passing smoke. Behavioral grading (node --test + tsc).",
      grading: {
        mustTouchPaths: [
          "src/authz/policy.ts",
          "src/limits/rate-limiter.ts",
          "src/audit/sink.ts",
          "src/metrics/exporter.ts",
          "src/facade.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 30,
      },
      timeoutMs: 150_000,
    },
    {
      id: "hard-spec-cursor-pagination-drain",
      name: "Cursor pagination off-by-one + concurrent stream drain",
      category: "bugfix",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "Sliding-window cursor pagination is exclusive when it should be " +
        "inclusive-after-cursor, drops the last page item when limit divides " +
        "exactly, and concurrent stream drain() can double-emit or stall on " +
        "the final chunk. Fix cursor.ts / window.ts / drain.ts. Behavioral " +
        "grading only.",
      grading: {
        mustTouchPaths: ["src/cursor.ts", "src/window.ts", "src/drain.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 26,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-spec-txn-idempotency-rollback",
      name: "Cross-module txn rollback + idempotency under partial failure",
      category: "bugfix",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "Transfer orchestration writes wallet, ledger, then outbox. A mid-flight " +
        "failure leaves partial commits; retrying the same idempotency key " +
        "double-applies. Make the cross-module transfer transactional (stage → " +
        "commit), roll back on partial failure, and treat completed keys as " +
        "idempotent. Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/wallet.ts",
          "src/ledger.ts",
          "src/outbox.ts",
          "src/transfer.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 120_000,
    },
    {
      id: "hard-spec-schema-version-compat",
      name: "Schema v1→v2 producer/consumer backward-compat migration",
      category: "refactor",
      suites: ["hard-polyglot-and-spec-contract"],
      prompt:
        "Producer emits schema v2 (`amountMinor` + `currency`) while consumers " +
        "still see v1 (`amount` float). Dual-read/dual-write is broken: v1 " +
        "payloads lose precision, v2 consumers reject legacy records, and the " +
        "migrator skips already-v2 rows incorrectly. Fix producer/consumer/" +
        "migrator/compat modules so v1↔v2 round-trips stay backward compatible. " +
        "Behavioral grading.",
      grading: {
        mustTouchPaths: [
          "src/producer.ts",
          "src/consumer.ts",
          "src/migrator.ts",
          "src/compat.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 120_000,
    },
  ];
