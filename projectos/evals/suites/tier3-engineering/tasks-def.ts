import type { EvalCommandSpec, EvalTaskDefinition } from "../../types.js";

const TS_TEST_CMD: EvalCommandSpec = {
  command: "node",
  args: ["--experimental-strip-types", "--test", "test.ts"],
  kind: "test",
  timeoutMs: 60_000,
};

const TS_TSC_CMD: EvalCommandSpec = {
  command: "tsc",
  args: ["--noEmit", "-p", "."],
  kind: "typecheck",
  timeoutMs: 45_000,
};

/** V24 tier-3 hard-engineering suite — four multi-module TypeScript tasks. */
export const TIER3_ENGINEERING_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] =
  [
    {
      id: "tier3-ts-multimodule-di-refactor",
      name: "Multi-module DI stack: sync to async + AbortSignal",
      category: "refactor",
      suites: ["tier3-engineering"],
      prompt:
        "The item repository, service, and controller layers still expose synchronous APIs while " +
        "callers already pass AbortSignal from the edge. Operations can hang after cancellation " +
        "because signals never reach the repository, and the shared interfaces do not model async " +
        "or optional cancellation consistently across modules. Align types and implementations so " +
        "every layer is async, propagates AbortSignal end-to-end, and aborted work rejects cleanly. " +
        "Grading is behavioral: node --test and tsc --noEmit only.",
      grading: {
        mustTouchPaths: [
          "src/types.ts",
          "src/repository.ts",
          "src/service.ts",
          "src/controller.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 32,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-async-lock-deadlock-fix",
      name: "Keyed async lock and pool: deadlock, timeout, ordering",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "Under concurrent load the keyed lock deadlocks when the same key is acquired nested, " +
        "waiters leaked by timed-out acquires never release queue slots, and wake order does not " +
        "match FIFO fairness. The resource pool built on this lock then stalls stress workloads. " +
        "Fix lock and pool so nested same-key acquire is safe, timeouts clean up waiters, " +
        "and contention preserves deterministic FIFO ordering. Grading is behavioral only.",
      grading: {
        mustTouchPaths: ["src/lock.ts", "src/pool.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 30,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-event-sourcing-snapshot-migration",
      name: "Event-sourced ledger: v1→v2 upcast and snapshot replay",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The ledger still stores schema v1 events; replays after compaction disagree with full " +
        "history because v1 payloads are not upcast to v2, the snapshot boundary drops or " +
        "double-applies tail events, and repeated replay is not idempotent. Restore ordered " +
        "replay from snapshot plus tail with correct v1→v2 upcasting and stable balances. " +
        "Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/upcast.ts",
          "src/snapshot.ts",
          "src/replay.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 36,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-protocol-framing-backpressure",
      name: "Framed stream parser with backpressure and error recovery",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The length-prefixed framing layer loses bytes when chunks split mid-frame, backpressure " +
        "never pauses the producer, and a malformed frame aborts the entire stream instead of " +
        "recovering so subsequent valid frames are still delivered. Fix framer and multiplexer so " +
        "partials reassemble, pause/resume honors consumer readiness, and bad frames are skipped " +
        "without dropping later good frames. Grading is behavioral only.",
      grading: {
        mustTouchPaths: ["src/framer.ts", "src/multiplexer.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 150_000,
    },
  ];