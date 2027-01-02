/**
 * X11-D — Frozen Path C live ceiling manifest (X9's 56-task DeepSeek run).
 *
 * The historical live ceiling grew 32 → 40 (X7-B) → 48 (X8-C) → 56 (X9-C).
 * This module freezes the **7 primary Path C suites** plus two supplemental
 * `large-repo` task ids so the offline integrity check locks exactly 56
 * unique task ids with valid fixtures / expected overlays.
 *
 * Pure + offline — no network.
 */

import { existsSync } from "node:fs";

import {
  expectedDirFor,
  fixtureDirFor,
  listFilesRecursive,
} from "./fixtures.js";
import { filterCodingTasksBySuite } from "./suites.js";
import {
  HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS,
  HARD_ENGINEERING_EVAL_TASKS,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS,
  HARD_RUNTIME_REGRESSION_EVAL_TASKS,
  LARGE_REPO_EVAL_TASKS,
  RUNTIME_FULLSTACK_EVAL_TASKS,
  SELF_REPO_EVAL_TASKS,
  TIER3_ENGINEERING_EVAL_TASKS,
  getEvalTask,
} from "./tasks/index.js";
import type { EvalTaskDefinition, EvalTaskSuite } from "./types.js";

/** Seven primary Path C suites composing the X9 live ceiling. */
export const PATH_C_LIVE_56_SUITE_IDS = [
  "self-repo",
  "runtime-fullstack",
  "hard-engineering",
  "tier3-engineering",
  "hard-runtime-regressions",
  "hard-architecture-refactor",
  "hard-polyglot-and-spec-contract",
] as const satisfies readonly EvalTaskSuite[];

export type PathCLive56SuiteId = (typeof PATH_C_LIVE_56_SUITE_IDS)[number];

/** Locked size of the X9 Path C live ceiling. */
export const PATH_C_LIVE_56_TASK_COUNT = 56;

/**
 * Two supplemental large-repo task ids that round the 7-suite unique union
 * (54) up to the historical 56-task live ceiling. Sorted for stability.
 */
export const PATH_C_LIVE_56_SUPPLEMENTAL_LARGE_REPO_TASK_IDS = [
  "large-repo-cascade-cancel-propagation",
  "large-repo-idempotency-ttl-race",
] as const;

function uniqueTasksById(
  tasks: readonly EvalTaskDefinition[],
): EvalTaskDefinition[] {
  const seen = new Set<string>();
  const out: EvalTaskDefinition[] = [];
  for (const task of tasks) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    out.push(task);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Primary 7-suite unique union (54 tasks) before large-repo supplements.
 */
export function listPathCLive56PrimaryTasks(): EvalTaskDefinition[] {
  const fromSuites = PATH_C_LIVE_56_SUITE_IDS.flatMap((suite) =>
    filterCodingTasksBySuite(suite),
  );
  // Prefer the typed suite exports for stable ordering when filters drift.
  const preferred = uniqueTasksById([
    ...SELF_REPO_EVAL_TASKS,
    ...RUNTIME_FULLSTACK_EVAL_TASKS,
    ...HARD_ENGINEERING_EVAL_TASKS,
    ...TIER3_ENGINEERING_EVAL_TASKS,
    ...HARD_RUNTIME_REGRESSION_EVAL_TASKS,
    ...HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS,
    ...HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS,
    ...fromSuites,
  ]);
  return preferred;
}

/**
 * Frozen 56-task Path C live ceiling (7 suites + 2 large-repo supplements).
 */
export function listPathCLive56Tasks(): EvalTaskDefinition[] {
  const primary = listPathCLive56PrimaryTasks();
  const supplemental = PATH_C_LIVE_56_SUPPLEMENTAL_LARGE_REPO_TASK_IDS.map(
    (id) => {
      const fromLarge = LARGE_REPO_EVAL_TASKS.find((t) => t.id === id);
      return fromLarge ?? getEvalTask(id);
    },
  );
  return uniqueTasksById([...primary, ...supplemental]);
}

export function listPathCLive56TaskIds(): readonly string[] {
  return listPathCLive56Tasks().map((t) => t.id);
}

export type PathCLive56FixtureIssue = {
  taskId: string;
  kind: "missing_fixture" | "empty_fixture" | "missing_expected" | "empty_expected";
  path: string;
};

export type PathCLive56ManifestReport = {
  ok: boolean;
  suiteIds: readonly PathCLive56SuiteId[];
  taskCount: number;
  expectedTaskCount: number;
  uniqueTaskIds: boolean;
  duplicateTaskIds: readonly string[];
  suiteCounts: Readonly<Record<string, number>>;
  fixtureIssues: readonly PathCLive56FixtureIssue[];
  taskIds: readonly string[];
};

/**
 * Offline integrity check for the frozen 56-task Path C live manifest.
 * Verifies suite registration, unique ids, count === 56, and fixture/expected
 * directories exist and are non-empty for every task.
 */
export function validatePathCLive56Manifest(): PathCLive56ManifestReport {
  const tasks = listPathCLive56Tasks();
  const taskIds = tasks.map((t) => t.id);
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of taskIds) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }

  const suiteCounts: Record<string, number> = {};
  for (const suite of PATH_C_LIVE_56_SUITE_IDS) {
    suiteCounts[suite] = filterCodingTasksBySuite(suite).length;
  }
  suiteCounts["large-repo-supplemental"] =
    PATH_C_LIVE_56_SUPPLEMENTAL_LARGE_REPO_TASK_IDS.length;

  const fixtureIssues: PathCLive56FixtureIssue[] = [];
  for (const task of tasks) {
    const fixtureId = task.fixtureId ?? task.id;
    const expectedId = task.expectedId ?? task.id;
    const fixtureDir = fixtureDirFor(fixtureId);
    const expectedDir = expectedDirFor(expectedId);
    if (!existsSync(fixtureDir)) {
      fixtureIssues.push({
        taskId: task.id,
        kind: "missing_fixture",
        path: fixtureDir,
      });
    } else if (listFilesRecursive(fixtureDir).length === 0) {
      fixtureIssues.push({
        taskId: task.id,
        kind: "empty_fixture",
        path: fixtureDir,
      });
    }
    if (!existsSync(expectedDir)) {
      fixtureIssues.push({
        taskId: task.id,
        kind: "missing_expected",
        path: expectedDir,
      });
    } else if (listFilesRecursive(expectedDir).length === 0) {
      fixtureIssues.push({
        taskId: task.id,
        kind: "empty_expected",
        path: expectedDir,
      });
    }
  }

  const uniqueTaskIds = duplicates.size === 0;
  const ok =
    uniqueTaskIds &&
    tasks.length === PATH_C_LIVE_56_TASK_COUNT &&
    fixtureIssues.length === 0 &&
    PATH_C_LIVE_56_SUITE_IDS.length === 7;

  return {
    ok,
    suiteIds: PATH_C_LIVE_56_SUITE_IDS,
    taskCount: tasks.length,
    expectedTaskCount: PATH_C_LIVE_56_TASK_COUNT,
    uniqueTaskIds,
    duplicateTaskIds: [...duplicates].sort((a, b) => a.localeCompare(b)),
    suiteCounts,
    fixtureIssues,
    taskIds,
  };
}
