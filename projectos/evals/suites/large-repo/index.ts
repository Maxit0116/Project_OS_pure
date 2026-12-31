/**
 * V10-1 / V11-3 Path C — `--suite large-repo`
 *
 * Large-repo blind-discovery benchmark: realistic ~40-file TypeScript monorepo
 * (packages/core|store|scheduler|api|cli) with six hard multi-file tasks.
 * Prompts contain ZERO file paths — agents must glob/grep/discover.
 *
 * V11-3 grading: behavioral `node --test` + `tsc --noEmit` only, plus
 * `minChangedPaths: 1` (no brittle exact `mustTouchPaths` lists).
 *
 * Template + materializer: `template/`, `materialize.ts`
 * Fixtures: `tasks/fixtures/large-repo-<task>/`
 * Oracles:  `tasks/expected/large-repo-<task>/`
 */

export { LARGE_REPO_EVAL_TASK_DEFINITIONS } from "./tasks-def.js";
export {
  buildExpected,
  buildFixture,
  materializeLargeRepoSuite,
} from "./materialize.js";
export { LARGE_REPO_TASK_IDS } from "./template/bugs.js";
export { correctMonorepo, countTsSources } from "./template/correct.js";
