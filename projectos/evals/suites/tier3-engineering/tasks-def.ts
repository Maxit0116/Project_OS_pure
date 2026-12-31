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

/** V24/V27/V29 tier-3 hard-engineering suite — twelve multi-module TypeScript tasks. */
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
    {
      id: "tier3-circular-dep-barrel-refactor",
      name: "Circular barrel imports: extract shared ports",
      category: "refactor",
      suites: ["tier3-engineering"],
      prompt:
        "A five-file TypeScript package wires User and Order services through a public " +
        "barrel index.ts. Peer modules value-import each other's factories from that barrel, " +
        "so createApp hits circular runtime initialization (undefined bindings / stack overflow) " +
        "and strict tsc rejects optional fields assigned into required record shapes. Extract " +
        "shared types/contracts, inject ports without barrel cycles, and keep the public export " +
        "surface stable. Grading is behavioral: node --test and tsc --noEmit only.",
      grading: {
        mustTouchPaths: [
          "src/types.ts",
          "src/user.ts",
          "src/order.ts",
          "src/registry.ts",
          "src/index.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 32,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-idempotent-retry-queue",
      name: "Idempotent retry queue with DLQ persistence",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The async retry queue drops idempotency under concurrent enqueue, uses wall-clock " +
        "Math.random/Date for backoff instead of the injectable clock, and loses dead-letter " +
        "entries across snapshot/restore. Fix store + queue + backoff so identical idempotency " +
        "keys coalesce under race, backoff/jitter is deterministic via the injected clock " +
        "(including clock.sleep), and max-attempt failures persist in the DLQ. Grading is " +
        "behavioral only.",
      grading: {
        mustTouchPaths: ["src/backoff.ts", "src/store.ts", "src/queue.ts"],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 30,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-wal-crash-recovery",
      name: "Append-only WAL: CRC, torn-tail, compaction",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The write-ahead log decoder invents partial records after a torn tail, CRC failures " +
        "desync the scanner, and compaction checkpoints use the wrong throughSeq so replay " +
        "duplicates or drops payloads across crash boundaries. Fix checksum verification, " +
        "recoverWal truncation to the last intact frame, and checkpoint/compact/replay so " +
        "simulated crash cuts and compaction stay idempotent. Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/checksum.ts",
          "src/wal.ts",
          "src/recover.ts",
          "src/compact.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 32,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-sse-proxy-backpressure-resume",
      name: "SSE proxy: Last-Event-ID, backpressure, drain",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The SSE streaming proxy resumes from Last-Event-ID with an off-by-one (skip or " +
        "duplicate), slow-consumer backpressure never clears pause after draining to lowWater, " +
        "and graceful shutdown returns an empty flush while leaving the buffer intact. Fix " +
        "cursor indexing, pause/resume watermarks, and shutdown drain so resume is exact and " +
        "buffered events flush cleanly. Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/cursor.ts",
          "src/backpressure.ts",
          "src/shutdown.ts",
          "src/proxy.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 28,
      },
      timeoutMs: 150_000,
    },
    {
      id: "tier3-event-sourcing-outbox-idempotency",
      name: "Transactional outbox: atomic commit, idempotent consumer, replay order",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The event-sourced transactional outbox can partially commit (domain without outbox) " +
        "under simulated crash, the consumer re-invokes handlers on at-least-once redelivery " +
        "instead of deduping by idempotency key, and crash-replay sorts by key rather than seq " +
        "while restore drops processed receipts. Fix store/outbox/consumer/replay so commits are " +
        "atomic, consumers are idempotent, and replay stays ordered and consistent after restore. " +
        "Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/store.ts",
          "src/outbox.ts",
          "src/consumer.ts",
          "src/replay.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 32,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-incremental-dag-cache-invalidation",
      name: "Incremental DAG: content-hash memo, diamond dirty, stale eviction",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The incremental build DAG hashes only local content (ignoring dependency hashes), " +
        "invalidate() dirties only the changed node so diamond dependents stay stale, and " +
        "cache.evict is a no-op leaving old artifacts after rebuild. Fix hash/invalidate/cache " +
        "(and builder wiring) so content-addressed memoization, transitive dirty propagation, " +
        "and stale-artifact eviction all hold. Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/hash.ts",
          "src/invalidate.ts",
          "src/cache.ts",
          "src/builder.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 32,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-streaming-json-framer-backpressure",
      name: "Streaming JSON framer: UTF-8 splits, backpressure, incomplete EOF",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The chunked NDJSON/length-prefixed stream framer corrupts multi-byte UTF-8 sequences " +
        "split across chunks, backpressure never pauses at highWater or resumes after drain, " +
        "and truncated frames at EOF are silently dropped instead of raising incomplete_eof. " +
        "Fix utf8/framer/backpressure/stream so partial UTF-8 reassembles, pause/resume watermarks " +
        "hold, and EOF errors are clean. Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/utf8.ts",
          "src/framer.ts",
          "src/backpressure.ts",
          "src/stream.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 30,
      },
      timeoutMs: 180_000,
    },
    {
      id: "tier3-rbac-policy-inheritance-conflict",
      name: "Hierarchical RBAC: deny precedence, wildcards, cycle-safe roles, audit",
      category: "bugfix",
      suites: ["tier3-engineering"],
      prompt:
        "The hierarchical RBAC evaluator lets allow win over explicit deny, resource wildcards " +
        "only exact-match, role inheritance emits duplicates on cycles instead of a visited-set " +
        "expansion, and audit entries disagree with the decision. Fix match/roles/policy/audit " +
        "so deny precedes allow, docs:* matches, cycles are unique/safe, and audits mirror " +
        "decisions. Grading is behavioral only.",
      grading: {
        mustTouchPaths: [
          "src/match.ts",
          "src/roles.ts",
          "src/policy.ts",
          "src/audit.ts",
        ],
        commands: [TS_TEST_CMD, TS_TSC_CMD],
        maxTurns: 30,
      },
      timeoutMs: 180_000,
    },
  ];