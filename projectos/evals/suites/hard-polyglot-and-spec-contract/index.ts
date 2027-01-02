/**
 * X9-C — live-runnable hard-polyglot-and-spec-contract suite (8 tasks).
 *
 * Expands the Path C live benchmark from 48 → 56 tasks with 4 polyglot
 * (C/C++/Java + X8-D PHP/C#/Swift codegen contract) fixtures and 4 hard
 * spec-contract / off-by-one state-machine fixtures targeting incomplete_plan
 * early exits and stuck_loop pagination/drain regressions.
 */
export {
  HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASK_DEFINITIONS,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_SUITE_ID,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_TASK_IDS,
} from "./tasks-def.js";
