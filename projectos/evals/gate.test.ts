import { describe, expect, it } from "vitest";

import {
  DEFAULT_REGRESSION_GATE_THRESHOLDS,
  evaluateRegressionGate,
  renderRegressionGateMarkdown,
} from "./gate.js";
import {
  buildReport,
  compareReports,
  renderComparisonMarkdown,
  renderGateReportMarkdown,
} from "./report.js";
import type {
  EvalGradeResult,
  EvalReport,
  EvalTaskDefinition,
  FailureTaxonomy,
} from "./types.js";

function grade(
  taskId: string,
  passed: boolean,
  taxonomy: FailureTaxonomy | null = null,
  extras?: Partial<EvalGradeResult>,
): EvalGradeResult {
  return {
    taskId,
    category: "bugfix",
    passed,
    failureTaxonomy: taxonomy,
    reasons: passed ? [] : ["fail"],
    turns: passed ? 1 : 3,
    durationMs: passed ? 10 : 40,
    changedPaths: [],
    ...extras,
  };
}

function reportFrom(
  runnerId: string,
  grades: EvalGradeResult[],
  telemetry?: EvalReport["telemetryTotals"],
): EvalReport {
  const tasks: EvalTaskDefinition[] = grades.map((g) => ({
    id: g.taskId,
    name: g.taskId,
    category: "bugfix",
    prompt: "p",
    grading: {},
  }));
  const report = buildReport({ runnerId, tasks, grades });
  if (telemetry) {
    return { ...report, telemetryTotals: telemetry };
  }
  return report;
}

describe("regression gate thresholds", () => {
  it("exposes sensible defaults", () => {
    expect(DEFAULT_REGRESSION_GATE_THRESHOLDS.maxPassAt1Drop).toBe(0);
    expect(DEFAULT_REGRESSION_GATE_THRESHOLDS.requireNoTaskRegressions).toBe(true);
    expect(DEFAULT_REGRESSION_GATE_THRESHOLDS.criticalBuckets).toContain("stuck_loop");
  });

  it("fails on task regressions and Pass@1 drop", () => {
    const baseline = reportFrom("baseline", [
      grade("a", true),
      grade("b", true),
    ]);
    const candidate = reportFrom("candidate", [
      grade("a", true),
      grade("b", false, "test_regression"),
    ]);
    const comparison = compareReports(baseline, candidate);
    expect(comparison.gatePass).toBe(false);
    expect(comparison.gate?.passed).toBe(false);
    expect(comparison.gateReasons.some((r) => r.includes("Pass@1"))).toBe(true);
    expect(comparison.gateReasons.some((r) => r.includes("b"))).toBe(true);
  });

  it("passes when candidate improves within thresholds", () => {
    const baseline = reportFrom("baseline", [
      grade("a", true),
      grade("b", false, "edit_mismatch"),
    ]);
    const candidate = reportFrom("candidate", [
      grade("a", true),
      grade("b", true),
    ]);
    const comparison = compareReports(baseline, candidate, {
      maxPassAt1Drop: 0,
      requireNoTaskRegressions: true,
    });
    expect(comparison.gatePass).toBe(true);
    expect(comparison.passAt1Delta).toBeCloseTo(0.5);
    expect(comparison.improvements).toEqual(["b"]);
  });

  it("allows a bounded Pass@1 drop when configured", () => {
    const baseline = reportFrom("baseline", [
      grade("a", true),
      grade("b", true),
      grade("c", true),
      grade("d", true),
    ]);
    // Drop 25pp (1/4) — allowed when maxPassAt1Drop = 0.30
    const candidate = reportFrom("candidate", [
      grade("a", true),
      grade("b", true),
      grade("c", true),
      grade("d", false, "incomplete_plan"),
    ]);
    const strict = compareReports(baseline, candidate, {
      maxPassAt1Drop: 0,
      requireNoTaskRegressions: false,
    });
    expect(strict.gatePass).toBe(false);

    const loose = compareReports(baseline, candidate, {
      maxPassAt1Drop: 0.3,
      maxPassAtKDrop: 0.3,
      requireNoTaskRegressions: false,
      criticalBuckets: [],
    });
    expect(loose.gatePass).toBe(true);
  });

  it("fails on excessive turn regression", () => {
    const baseline = reportFrom("baseline", [
      { ...grade("a", true), turns: 1 },
      { ...grade("b", true), turns: 1 },
    ]);
    const candidate = reportFrom("candidate", [
      { ...grade("a", true), turns: 5 },
      { ...grade("b", true), turns: 5 },
    ]);
    const comparison = compareReports(baseline, candidate, {
      maxAvgTurnsIncrease: 1,
      requireNoTaskRegressions: true,
    });
    expect(comparison.gatePass).toBe(false);
    expect(comparison.gateReasons.some((r) => r.includes("Avg turns"))).toBe(true);
  });

  it("fails on token / cost efficiency regression", () => {
    const baseline = reportFrom(
      "baseline",
      [grade("a", true)],
      { inputTokens: 100, outputTokens: 100, totalCostUsd: 0.02, tasksWithTelemetry: 1 },
    );
    const candidate = reportFrom(
      "candidate",
      [grade("a", true)],
      { inputTokens: 400, outputTokens: 400, totalCostUsd: 0.1, tasksWithTelemetry: 1 },
    );
    const comparison = compareReports(baseline, candidate, {
      maxTokenIncreaseRatio: 1.5,
      maxCostIncreaseRatio: 2,
      requireNoTaskRegressions: true,
    });
    expect(comparison.gatePass).toBe(false);
    expect(comparison.gateReasons.some((r) => r.includes("Token"))).toBe(true);
    expect(comparison.gateReasons.some((r) => r.includes("Cost"))).toBe(true);
  });

  it("fails when a new critical failure bucket appears", () => {
    const baseline = reportFrom("baseline", [
      grade("a", true),
      grade("b", false, "edit_mismatch"),
    ]);
    const candidate = reportFrom("candidate", [
      grade("a", true),
      grade("b", false, "stuck_loop"),
    ]);
    const comparison = compareReports(baseline, candidate, {
      requireNoTaskRegressions: false,
      maxPassAt1Drop: 1,
      criticalBuckets: ["stuck_loop", "timeout_or_hang"],
    });
    expect(comparison.gatePass).toBe(false);
    expect(comparison.gate?.newCriticalBuckets).toContain("stuck_loop");
    expect(comparison.gateReasons.some((r) => r.includes("stuck_loop"))).toBe(true);
  });

  it("honors maxNewFailuresPerBucket caps", () => {
    const baseline = reportFrom("baseline", [
      grade("a", false, "test_regression"),
      grade("b", true),
      grade("c", true),
    ]);
    const candidate = reportFrom("candidate", [
      grade("a", false, "test_regression"),
      grade("b", false, "test_regression"),
      grade("c", false, "test_regression"),
    ]);
    const gate = evaluateRegressionGate({
      baseline,
      candidate,
      comparison: compareReports(baseline, candidate, {
        requireNoTaskRegressions: false,
        maxPassAt1Drop: 1,
        criticalBuckets: [],
      }),
      thresholds: {
        requireNoTaskRegressions: false,
        maxPassAt1Drop: 1,
        criticalBuckets: [],
        maxNewFailuresPerBucket: { test_regression: 1 },
      },
    });
    expect(gate.passed).toBe(false);
    expect(gate.reasons.some((r) => r.includes("test_regression"))).toBe(true);
    expect(gate.failureTaxonomyDelta.test_regression).toBe(2);
  });

  it("tracks Pass@k deltas alongside Pass@1", () => {
    const baseline = reportFrom("baseline", [grade("a", true), grade("b", true)]);
    const candidate = reportFrom("candidate", [
      grade("a", true),
      grade("b", false, "unknown"),
    ]);
    const comparison = compareReports(baseline, candidate);
    expect(comparison.baselinePassAtK).toBe(1);
    expect(comparison.candidatePassAtK).toBe(0.5);
    expect(comparison.passAtKDelta).toBeCloseTo(-0.5);
    expect(comparison.gate?.passAtKDrop).toBeCloseTo(0.5);
  });
});

describe("Markdown / JSON gate report rendering", () => {
  it("renders a clean Markdown summary table for PR / CI", () => {
    const baseline = reportFrom(
      "mock-reference",
      [grade("keep", true), grade("regress", true)],
      { inputTokens: 50, outputTokens: 50, totalCostUsd: 0.01, tasksWithTelemetry: 2 },
    );
    const candidate = reportFrom(
      "tool-loop",
      [grade("keep", true), grade("regress", false, "stuck_loop")],
      { inputTokens: 80, outputTokens: 80, totalCostUsd: 0.02, tasksWithTelemetry: 2 },
    );
    const comparison = compareReports(baseline, candidate, {
      maxPassAt1Drop: 0,
      maxTokenIncreaseRatio: 1.2,
      criticalBuckets: ["stuck_loop"],
    });
    const md = renderGateReportMarkdown({ baseline, candidate, comparison });
    expect(md).toContain("# Eval Regression Gate");
    expect(md).toContain("| Metric |");
    expect(md).toContain("Pass@1");
    expect(md).toContain("Pass@k");
    expect(md).toContain("**Gate: FAIL**");
    expect(md).toContain("stuck_loop");
    expect(md).toContain("Task regressions");
    expect(md).toContain("`regress`");

    const cmpMd = renderComparisonMarkdown(comparison);
    expect(cmpMd).toContain("Gate: FAIL");
    expect(cmpMd).toContain("Gate violations");

    expect(comparison.gate).toBeDefined();
    const gateMd = renderRegressionGateMarkdown({
      comparison,
      gate: comparison.gate!,
      baseline,
      candidate,
    });
    expect(gateMd).toContain("Failure taxonomy Δ");
    expect(gateMd).toContain("Tokens (in+out)");
  });

  it("renders PASS gate markdown when green", () => {
    const baseline = reportFrom("baseline", [grade("a", true)]);
    const candidate = reportFrom("candidate", [grade("a", true)]);
    const comparison = compareReports(baseline, candidate);
    expect(comparison.gatePass).toBe(true);
    const md = renderGateReportMarkdown({ baseline, candidate, comparison });
    expect(md).toContain("**Gate: PASS**");
    expect(md).toContain("No threshold violations");
  });
});
