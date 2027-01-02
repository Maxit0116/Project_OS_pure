/**
 * X8-C — live-runnable hard-architecture-refactor suite (8 tasks).
 *
 * Expands the Path C live benchmark from 40 → 48 tasks with multi-module
 * architecture / refactor fixtures (schema migration, async cancellation,
 * transactional state machines, pubsub, dep-graph, TS unions, streaming
 * parsers, and config/secret redaction).
 */
export {
  HARD_ARCHITECTURE_REFACTOR_EVAL_TASK_DEFINITIONS,
  HARD_ARCHITECTURE_REFACTOR_SUITE_ID,
  HARD_ARCHITECTURE_REFACTOR_TASK_IDS,
} from "./tasks-def.js";
