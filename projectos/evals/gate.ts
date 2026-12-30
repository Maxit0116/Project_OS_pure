/**
 * AG-14: Configurable eval regression gate.
 *
 * Compares candidate vs baseline on Pass@1, Pass@k, turns, token/cost
 * efficiency, and failure-taxonomy deltas. Returns structured reasons and a
 * boolean suitable for non-zero CI exit codes.
 */

import { emptyTrajectoryTaxonomyCounts } from "./classifier.js";
import type {
  EvalReport,
  FailureTaxonomy,
  RegressionGateResult,
  RegressionGateThresholds,
  ReportComparison,
  TrajectoryFailureDistribution,
} from "./types.js";

/** Default thresholds: any task regression or Pass@1 drop fails the gate. */
export const DEFAULT_REGRESSION_GATE_THRESHOLDS: Required<
  Pick<
    RegressionGateThresholds,
    | "maxPassAt1Drop"
    | "maxPassAtKDrop"
    | "maxAvgTurnsIncrease"
    | "maxTokenIncreaseRatio"
    | "maxCostIncreaseRatio"
    | "requireNoTaskRegressions"
    | "criticalBuckets"
  >
> = {
  maxPassAt1Drop: 0,
  maxPassAtKDrop: 0,
  maxAvgTurnsIncrease: Number.POSITIVE_INFINITY,
  maxTokenIncreaseRatio: Number.POSITIVE_INFINITY,
  maxCostIncreaseRatio: Number.POSITIVE_INFINITY,
  requireNoTaskRegressions: true,
  criticalBuckets: [
    "stuck_loop",
    "permission_denied",
    "timeout_or_hang",
    "context_overflow",
  ],
};

function taxonomyDelta(
  baseline: Readonly<Record<FailureTaxonomy, number>>,
  candidate: Readonly<Record<FailureTaxonomy, number>>,
): Readonly<Record<FailureTaxonomy, number>> {
  const out = emptyTrajectoryTaxonomyCounts();
  for (const key of Object.keys(out) as FailureTaxonomy[]) {
    out[key] = (candidate[key] ?? 0) - (baseline[key] ?? 0);
  }
  return out;
}

function totalTokens(report: EvalReport): number {
  const t = report.telemetryTotals;
  if (!t) return 0;
  return (t.inputTokens ?? 0) + (t.outputTokens ?? 0);
}

function totalCost(report: EvalReport): number {
  return report.telemetryTotals?.totalCostUsd ?? 0;
}

/**
 * Evaluate configurable regression thresholds against a ReportComparison + reports.
 */
export function evaluateRegressionGate(input: {
  baseline: EvalReport;
  candidate: EvalReport;
  comparison: ReportComparison;
  thresholds?: RegressionGateThresholds;
}): RegressionGateResult {
  const thresholds: RegressionGateThresholds = {
    ...DEFAULT_REGRESSION_GATE_THRESHOLDS,
    ...input.thresholds,
  };
  const { baseline, candidate, comparison } = input;
  const reasons: string[] = [];

  const passAt1Drop = baseline.passAt1 - candidate.passAt1;
  const maxPassAt1Drop = thresholds.maxPassAt1Drop ?? DEFAULT_REGRESSION_GATE_THRESHOLDS.maxPassAt1Drop;
  if (passAt1Drop > maxPassAt1Drop + 1e-12) {
    reasons.push(
      `Pass@1 dropped ${(passAt1Drop * 100).toFixed(1)} pp ` +
        `(max allowed ${(maxPassAt1Drop * 100).toFixed(1)} pp)`,
    );
  }

  const baselinePassAtK = baseline.passAtK ?? baseline.passAt1;
  const candidatePassAtK = candidate.passAtK ?? candidate.passAt1;
  const passAtKDrop = baselinePassAtK - candidatePassAtK;
  const maxPassAtKDrop = thresholds.maxPassAtKDrop ?? DEFAULT_REGRESSION_GATE_THRESHOLDS.maxPassAtKDrop;
  if (passAtKDrop > maxPassAtKDrop + 1e-12) {
    reasons.push(
      `Pass@k dropped ${(passAtKDrop * 100).toFixed(1)} pp ` +
        `(max allowed ${(maxPassAtKDrop * 100).toFixed(1)} pp)`,
    );
  }

  const turnIncrease = comparison.turnCountDelta;
  const maxAvgTurnsIncrease =
    thresholds.maxAvgTurnsIncrease ?? DEFAULT_REGRESSION_GATE_THRESHOLDS.maxAvgTurnsIncrease;
  if (Number.isFinite(maxAvgTurnsIncrease) && turnIncrease > maxAvgTurnsIncrease + 1e-12) {
    reasons.push(
      `Avg turns increased by ${turnIncrease.toFixed(2)} ` +
        `(max allowed ${maxAvgTurnsIncrease.toFixed(2)})`,
    );
  }

  const baseTokens = totalTokens(baseline);
  const candTokens = totalTokens(candidate);
  const maxTokenIncreaseRatio =
    thresholds.maxTokenIncreaseRatio ?? DEFAULT_REGRESSION_GATE_THRESHOLDS.maxTokenIncreaseRatio;
  if (
    Number.isFinite(maxTokenIncreaseRatio) &&
    baseTokens > 0 &&
    candTokens / baseTokens > maxTokenIncreaseRatio + 1e-12
  ) {
    reasons.push(
      `Token usage ratio ${(candTokens / baseTokens).toFixed(2)}x exceeds max ${maxTokenIncreaseRatio.toFixed(2)}x`,
    );
  }

  const baseCost = totalCost(baseline);
  const candCost = totalCost(candidate);
  const maxCostIncreaseRatio =
    thresholds.maxCostIncreaseRatio ?? DEFAULT_REGRESSION_GATE_THRESHOLDS.maxCostIncreaseRatio;
  if (
    Number.isFinite(maxCostIncreaseRatio) &&
    baseCost > 0 &&
    candCost / baseCost > maxCostIncreaseRatio + 1e-12
  ) {
    reasons.push(
      `Cost ratio ${(candCost / baseCost).toFixed(2)}x exceeds max ${maxCostIncreaseRatio.toFixed(2)}x`,
    );
  }

  if (
    (thresholds.requireNoTaskRegressions ??
      DEFAULT_REGRESSION_GATE_THRESHOLDS.requireNoTaskRegressions) &&
    comparison.regressions.length > 0
  ) {
    reasons.push(`Task regressions: ${comparison.regressions.join(", ")}`);
  }

  const failureTaxonomyDelta = taxonomyDelta(
    baseline.failureTaxonomyCounts,
    candidate.failureTaxonomyCounts,
  );

  const critical =
    thresholds.criticalBuckets ?? DEFAULT_REGRESSION_GATE_THRESHOLDS.criticalBuckets;
  const newCriticalBuckets: FailureTaxonomy[] = [];
  for (const bucket of critical) {
    const baseCount = baseline.failureTaxonomyCounts[bucket] ?? 0;
    const candCount = candidate.failureTaxonomyCounts[bucket] ?? 0;
    if (baseCount === 0 && candCount > 0) {
      newCriticalBuckets.push(bucket);
      reasons.push(`New critical failure bucket: \`${bucket}\` (count ${candCount})`);
    }
  }

  if (thresholds.maxNewFailuresPerBucket) {
    for (const [bucket, maxNew] of Object.entries(thresholds.maxNewFailuresPerBucket) as Array<
      [FailureTaxonomy, number]
    >) {
      const delta = failureTaxonomyDelta[bucket] ?? 0;
      if (delta > maxNew) {
        reasons.push(
          `Failure bucket \`${bucket}\` grew by ${delta} (max new ${maxNew})`,
        );
      }
    }
  }

  return {
    passed: reasons.length === 0,
    reasons,
    thresholds,
    passAt1Drop,
    passAtKDrop,
    turnCountDelta: comparison.turnCountDelta,
    tokenRatio:
      baseTokens > 0 ? candTokens / baseTokens : candTokens > 0 ? Number.POSITIVE_INFINITY : 1,
    costRatio:
      baseCost > 0 ? candCost / baseCost : candCost > 0 ? Number.POSITIVE_INFINITY : 1,
    failureTaxonomyDelta,
    newCriticalBuckets,
  };
}

/** Render a compact Markdown table suitable for PR / CI job summaries. */
export function renderRegressionGateMarkdown(input: {
  comparison: ReportComparison;
  gate: RegressionGateResult;
  baseline: EvalReport;
  candidate: EvalReport;
}): string {
  const { comparison, gate, baseline, candidate } = input;
  const lines: string[] = [
    `# Eval Regression Gate`,
    "",
    `| Metric | Baseline (\`${baseline.runnerId}\`) | Candidate (\`${candidate.runnerId}\`) | Δ |`,
    `|---|---:|---:|---:|`,
    `| Pass@1 | ${(baseline.passAt1 * 100).toFixed(1)}% | ${(candidate.passAt1 * 100).toFixed(1)}% | ${(comparison.passAt1Delta * 100).toFixed(1)} pp |`,
    `| Pass@k | ${((baseline.passAtK ?? baseline.passAt1) * 100).toFixed(1)}% | ${((candidate.passAtK ?? candidate.passAt1) * 100).toFixed(1)}% | ${(-gate.passAtKDrop * 100).toFixed(1)} pp |`,
    `| Avg turns | ${baseline.avgTurns.toFixed(2)} | ${candidate.avgTurns.toFixed(2)} | ${comparison.turnCountDelta >= 0 ? "+" : ""}${comparison.turnCountDelta.toFixed(2)} |`,
    `| Avg duration | ${baseline.avgDurationMs.toFixed(0)} ms | ${candidate.avgDurationMs.toFixed(0)} ms | ${comparison.durationDeltaMs >= 0 ? "+" : ""}${comparison.durationDeltaMs.toFixed(0)} ms |`,
  ];

  const bTok = totalTokens(baseline);
  const cTok = totalTokens(candidate);
  if (bTok > 0 || cTok > 0) {
    lines.push(
      `| Tokens (in+out) | ${bTok} | ${cTok} | ${gate.tokenRatio === Number.POSITIVE_INFINITY ? "n/a" : `${gate.tokenRatio.toFixed(2)}x`} |`,
    );
  }
  const bCost = totalCost(baseline);
  const cCost = totalCost(candidate);
  if (bCost > 0 || cCost > 0) {
    lines.push(
      `| Cost USD | $${bCost.toFixed(4)} | $${cCost.toFixed(4)} | ${gate.costRatio === Number.POSITIVE_INFINITY ? "n/a" : `${gate.costRatio.toFixed(2)}x`} |`,
    );
  }

  lines.push(
    "",
    `**Gate: ${gate.passed ? "PASS" : "FAIL"}**`,
    "",
  );

  if (gate.reasons.length === 0) {
    lines.push(`No threshold violations.`);
  } else {
    lines.push(`## Violations`, "");
    for (const reason of gate.reasons) {
      lines.push(`- ${reason}`);
    }
  }

  lines.push("", `## Failure taxonomy Δ`, "");
  lines.push(`| Bucket | Baseline | Candidate | Δ |`);
  lines.push(`|---|---:|---:|---:|`);
  let anyTaxonomy = false;
  for (const bucket of Object.keys(gate.failureTaxonomyDelta) as FailureTaxonomy[]) {
    const b = baseline.failureTaxonomyCounts[bucket] ?? 0;
    const c = candidate.failureTaxonomyCounts[bucket] ?? 0;
    const d = gate.failureTaxonomyDelta[bucket] ?? 0;
    if (b === 0 && c === 0) continue;
    anyTaxonomy = true;
    const sign = d > 0 ? "+" : "";
    lines.push(`| \`${bucket}\` | ${b} | ${c} | ${sign}${d} |`);
  }
  if (!anyTaxonomy) {
    lines.push(`| _(none)_ | 0 | 0 | 0 |`);
  }

  if (comparison.regressions.length > 0) {
    lines.push("", `## Task regressions`, "");
    for (const id of comparison.regressions) lines.push(`- \`${id}\``);
  }
  if (comparison.improvements.length > 0) {
    lines.push("", `## Task improvements`, "");
    for (const id of comparison.improvements) lines.push(`- \`${id}\``);
  }

  lines.push("");
  return `${lines.join("\n").trimEnd()}\n`;
}

/** Summarize a trajectory failure distribution as Markdown. */
export function renderFailureDistributionMarkdown(
  distribution: TrajectoryFailureDistribution,
): string {
  const lines: string[] = [
    `## Trajectory failure distribution`,
    "",
    `- Classified failures: ${distribution.totalClassified}`,
    "",
    `| Bucket | Count | Fix hint |`,
    `|---|---:|---|`,
  ];
  if (distribution.topBuckets.length === 0) {
    lines.push(`| _(none)_ | 0 | |`);
  } else {
    for (const row of distribution.topBuckets) {
      const hint = distribution.fixHints[row.bucket] ?? "";
      lines.push(`| \`${row.bucket}\` | ${row.count} | ${hint} |`);
    }
  }
  lines.push("");
  return `${lines.join("\n").trimEnd()}\n`;
}
