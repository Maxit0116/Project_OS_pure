/**
 * X5-B — offline-verified hard regression suite.
 *
 * Four high-signal multi-file fixtures covering SSE/HTTP drain on client
 * abort, WAL checkpoint + torn-tail recovery, keyed async lock FIFO timeout,
 * and schema/contract migration with a protected config file.
 */
export {
  X5B_HARD_REGRESSION_EVAL_TASK_DEFINITIONS,
  X5B_HARD_REGRESSION_TASK_IDS,
  X5B_HARD_REGRESSION_SUITE_ID,
} from "./tasks-def.js";
