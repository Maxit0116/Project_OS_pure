/**
 * Run AG-13 stress scenarios and fold results into the shared EvalReport shape.
 */

import { emptyTaxonomyCounts } from "../grader.js";
import { buildReport } from "../report.js";
import type {
  EvalGradeResult,
  EvalReport,
  EvalTaskDefinition,
  FailureTaxonomy,
} from "../types.js";
import { STRESS_SCENARIOS } from "./scenarios/index.js";
import {
  stressCategoryToEval,
  type StressScenario,
  type StressScenarioResult,
} from "./types.js";

export interface RunStressSuiteResult {
  report: EvalReport;
  results: readonly StressScenarioResult[];
  grades: readonly EvalGradeResult[];
}

function resultToGrade(result: StressScenarioResult): EvalGradeResult {
  return {
    taskId: result.scenarioId,
    category: stressCategoryToEval(result.category),
    passed: result.passed,
    failureTaxonomy: result.failureTaxonomy,
    reasons: result.reasons,
    turns: typeof result.metrics.steps === "number" ? result.metrics.steps : 1,
    durationMs: result.durationMs,
    changedPaths: [],
  };
}

function resultToTask(result: StressScenarioResult): EvalTaskDefinition {
  return {
    id: result.scenarioId,
    name: result.name,
    category: stressCategoryToEval(result.category),
    suites: ["endurance"],
    prompt: `[stress] ${result.name}`,
    grading: {},
  };
}

/**
 * Execute every registered stress scenario (or a filtered subset).
 */
export async function runStressSuite(options?: {
  scenarios?: readonly StressScenario[];
  signal?: AbortSignal;
  runnerId?: string;
}): Promise<RunStressSuiteResult> {
  const scenarios = options?.scenarios ?? STRESS_SCENARIOS;
  const results: StressScenarioResult[] = [];

  for (const scenario of scenarios) {
    if (options?.signal?.aborted) {
      results.push({
        scenarioId: scenario.id,
        name: scenario.name,
        category: scenario.category,
        passed: false,
        durationMs: 0,
        reasons: ["Stress suite aborted"],
        failureTaxonomy: "unknown" satisfies FailureTaxonomy,
        metrics: {},
      });
      break;
    }

    const timeoutMs = scenario.timeoutMs ?? 60_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        scenario.run(options?.signal),
        new Promise<StressScenarioResult>((resolve) => {
          timer = setTimeout(() => {
            resolve({
              scenarioId: scenario.id,
              name: scenario.name,
              category: scenario.category,
              passed: false,
              durationMs: timeoutMs,
              reasons: [`Exceeded scenario timeout (${timeoutMs} ms)`],
              failureTaxonomy: "timeout_or_hang",
              metrics: {},
            });
          }, timeoutMs);
        }),
      ]);
      results.push(result);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const grades = results.map(resultToGrade);
  const tasks = results.map(resultToTask);
  const report = buildReport({
    runnerId: options?.runnerId ?? "stress-harness",
    tasks,
    grades,
  });

  // Ensure taxonomy keys exist even when buildReport already fills them.
  if (!report.failureTaxonomyCounts) {
    return {
      report: { ...report, failureTaxonomyCounts: emptyTaxonomyCounts() },
      results,
      grades,
    };
  }

  return { report, results, grades };
}

export function listStressScenarioIds(): string[] {
  return STRESS_SCENARIOS.map((s) => s.id);
}
