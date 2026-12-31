/**
 * V14-3 Path C — `--suite runtime-fullstack`
 *
 * Three live HTTP/API Node server bugfix tasks graded by booting the
 * workspace `server.mjs` and running `runRuntimeVerification` assertions.
 *
 * Fixtures: `tasks/fixtures/<task-id>/`
 * Oracles:  `tasks/expected/<task-id>/`
 */

export { RUNTIME_FULLSTACK_EVAL_TASK_DEFINITIONS } from "./tasks-def.js";
export {
  RUNTIME_FULLSTACK_TASK_IDS,
  buildRuntimeFullstackSpec,
  isRuntimeFullstackTaskId,
  type RuntimeFullstackTaskId,
} from "./specs.js";
