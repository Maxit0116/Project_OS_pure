/**
 * V13-1 Path C — `--suite real-repo-replay`
 *
 * True full-repo commit-replay benchmark against an isolated snapshot of the
 * real Project_OS_pure `projectos/` TypeScript codebase (hundreds of sources,
 * real vitest suites, real tsconfig). Prompts contain ZERO file paths.
 *
 * Snapshot engine: `snapshot-engine.ts`
 * Bug injections:  `bugs.ts`
 * Markers/oracles: `tasks/fixtures|expected/real-repo-replay-*`
 */

export { REAL_REPO_REPLAY_EVAL_TASK_DEFINITIONS } from "./tasks-def.js";
export {
  REAL_REPO_REPLAY_BUGS,
  REAL_REPO_REPLAY_EXTRA_BUGS,
  REAL_REPO_REPLAY_TASK_IDS,
  isRealRepoReplayTaskId,
} from "./bugs.js";
export type { RealRepoReplayTaskId, RealRepoReplayBugPatch } from "./bugs.js";
export {
  REAL_REPO_REPLAY_MARKER,
  applyBugInjection,
  copyProjectOsSources,
  countSnapshotTsSources,
  diffRealRepoReplayChangedPaths,
  ensureRealRepoReplayBaseline,
  goldPathsForTask,
  gradingCommandsForTask,
  isRealRepoReplayFixtureDir,
  materializeRealRepoReplayWorkspace,
  projectosRootForReplay,
  readCleanGoldContent,
  readRealRepoReplayMarker,
  smokeBehavioralGrade,
} from "./snapshot-engine.js";
export { materializeRealRepoReplaySuite } from "./materialize.js";
