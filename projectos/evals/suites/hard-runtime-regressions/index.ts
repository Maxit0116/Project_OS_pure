/**
 * X7-B — live-runnable hard-runtime-regressions suite (8 tasks).
 *
 * Combines the 4 gold-verified X5-B hard regressions with 4 new multi-file
 * runtime fixtures so the live benchmark expands from 32 → 40 tasks.
 */
export {
  HARD_RUNTIME_NEW_EVAL_TASK_DEFINITIONS,
  HARD_RUNTIME_NEW_TASK_IDS,
  HARD_RUNTIME_REGRESSION_EVAL_TASK_DEFINITIONS,
  HARD_RUNTIME_REGRESSION_SUITE_ID,
  HARD_RUNTIME_REGRESSION_TASK_IDS,
} from "./tasks-def.js";
