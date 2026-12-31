/**
 * Eval suite catalog — keeps default CI on the fast core coding suite while
 * exposing endurance + stress benchmarks via `--suite`.
 */

import { EVAL_TASKS } from "./tasks/index.js";
import type { EvalTaskDefinition } from "./types.js";

/** Named suites selectable from the CLI. */
export type EvalSuiteId =
  | "core"
  | "endurance"
  | "realworld"
  | "self-repo"
  | "large-repo"
  | "real-repo-replay"
  | "stress"
  | "all";

export const EVAL_SUITE_IDS: readonly EvalSuiteId[] = [
  "core",
  "endurance",
  "realworld",
  "self-repo",
  "large-repo",
  "real-repo-replay",
  "stress",
  "all",
] as const;

/** Default suite for CI / `npm run eval:mock` — the original 22-task catalog. */
export const DEFAULT_EVAL_SUITE: EvalSuiteId = "core";

export function normalizeSuiteId(raw: string): EvalSuiteId {
  const key = raw.trim().toLowerCase();
  if ((EVAL_SUITE_IDS as readonly string[]).includes(key)) {
    return key as EvalSuiteId;
  }
  throw new Error(
    `Unknown suite "${raw}". Expected one of: ${EVAL_SUITE_IDS.join(", ")}`,
  );
}

/**
 * Suite membership for a coding task.
 * Tasks without an explicit `suites` field belong to `core` only.
 */
export function taskSuitesOf(
  task: EvalTaskDefinition,
): readonly (
  | "core"
  | "endurance"
  | "realworld"
  | "self-repo"
  | "large-repo"
  | "real-repo-replay"
)[] {
  if (task.suites && task.suites.length > 0) return task.suites;
  return ["core"];
}

/** Coding tasks that belong to the requested suite (excludes stress harness). */
export function filterCodingTasksBySuite(
  suite: EvalSuiteId,
  tasks: readonly EvalTaskDefinition[] = EVAL_TASKS,
): EvalTaskDefinition[] {
  if (suite === "all") return [...tasks];
  if (suite === "stress") return [];
  return tasks.filter((task) => taskSuitesOf(task).includes(suite));
}

/** Whether the stress scenario harness should run for this suite. */
export function suiteIncludesStress(suite: EvalSuiteId): boolean {
  return suite === "stress" || suite === "all";
}

/** Whether coding tasks should run for this suite. */
export function suiteIncludesCodingTasks(suite: EvalSuiteId): boolean {
  return suite !== "stress";
}
