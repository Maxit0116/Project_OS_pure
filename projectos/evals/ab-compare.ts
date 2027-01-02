/**
 * V13-2 honest A/B scorecard: DeepSeek raw baseline vs Path C candidate.
 *
 * Compares two eval JSON reports (or live runner outputs) with McNemar-style
 * paired win/loss accounting on the exact same task set.
 *
 * V30: optional ceiling-telemetry summary (defaults to 0 when absent so
 * Track C stays backward-compatible with V28/V29 artifacts).
 */
import type {
  EvalReport,
  EvalTaskReport,
  FailureTaxonomy,
} from "./types.js";
import { emptyTaxonomyCounts } from "./grader.js";
import {
  formatV30CeilingTelemetryLine,
  type V30CeilingTelemetry,
} from "./telemetry.js";
import {
  emptyX2AdoptionTotals,
  formatX2AdoptionTelemetryLine,
  hasX2AdoptionTotals,
  type EvalX2AdoptionTotals,
  x2CachePrefixStableRate,
  x2RepoBootstrapInjectedRate,
  x2RepoBootstrapTokensAvg,
} from "./x2-adoption-telemetry.js";
import {
  emptyX6LiveTelemetry,
  formatX6LiveTelemetryLine,
  type X6LiveTelemetry,
} from "./x6-live-telemetry.js";

export type AbV30CeilingPair = {
  baseline: V30CeilingTelemetry;
  candidate: V30CeilingTelemetry;
};

export type AbX6LivePair = {
  baseline: X6LiveTelemetry;
  candidate: X6LiveTelemetry;
};

export type AbX2AdoptionPair = {
  baseline: EvalX2AdoptionTotals;
  candidate: EvalX2AdoptionTotals;
};

export type AbTaskOutcome =
  | "candidate_won"
  | "baseline_won"
  | "both_passed"
  | "both_failed";

export interface AbTaskRow {
  taskId: string;
  name: string;
  outcome: AbTaskOutcome;
  baselinePassed: boolean;
  candidatePassed: boolean;
  baselineTurns: number;
  candidateTurns: number;
  baselineWallClockMs: number;
  candidateWallClockMs: number;
  baselineInputTokens: number;
  candidateInputTokens: number;
  baselineOutputTokens: number;
  candidateOutputTokens: number;
  baselineFailureCategory: FailureTaxonomy | null;
  candidateFailureCategory: FailureTaxonomy | null;
}

export interface AbHeadlineMetricPair {
  baseline: number;
  candidate: number;
  /** Absolute delta (candidate − baseline). */
  delta: number;
  /** Percentage-point delta when the metric is a rate (0..1 → pp). */
  deltaPp?: number;
  /** Percent change relative to baseline when baseline ≠ 0. */
  deltaPct?: number | null;
}

export interface AbMcNemarSummary {
  /** Candidate passed, baseline failed. */
  candidateOnlyPass: number;
  /** Baseline passed, candidate failed. */
  baselineOnlyPass: number;
  bothPass: number;
  bothFail: number;
  /** Net candidate wins = candidateOnlyPass − baselineOnlyPass. */
  netWins: number;
  /** Tasks compared (intersection of task ids). */
  pairedTasks: number;
}

export interface AbCompareReport {
  schemaVersion: 1;
  generatedAt: string;
  baselineRunnerId: string;
  candidateRunnerId: string;
  headline: {
    passAt1: AbHeadlineMetricPair;
    totalTokens: AbHeadlineMetricPair;
    wallClockMs: AbHeadlineMetricPair;
    avgTurns: AbHeadlineMetricPair;
    cacheHitRate: AbHeadlineMetricPair;
    failureBreakdown: {
      baseline: Readonly<Record<FailureTaxonomy, number>>;
      candidate: Readonly<Record<FailureTaxonomy, number>>;
      delta: Readonly<Record<FailureTaxonomy, number>>;
    };
    /** V30 ceiling counters (always present; 0 when reports omit them). */
    v30Ceiling: AbV30CeilingPair;
    /**
     * X3-B X2 adoption totals (always present; empty/zero when reports omit
     * x2Adoption so older artifacts stay readable).
     */
    x2Adoption: AbX2AdoptionPair;
    /**
     * X5-B escalation counters for `--escalate-on-fail` A/B scorecards
     * (zeros when reports omit them).
     */
    escalation: {
      baseline: {
        escalationsAttempted: number;
        escalationsRecovered: number;
        escalationTokens: number;
      };
      candidate: {
        escalationsAttempted: number;
        escalationsRecovered: number;
        escalationTokens: number;
      };
    };
    /**
     * X6-B live-loop counters (always present; 0 when reports omit them).
     */
    x6Live: AbX6LivePair;
    /**
     * X7-B: clean-context critic triggers (always present; 0 when omitted /
     * pre-X7-A).
     */
    cleanContextCriticTriggers: AbHeadlineMetricPair;
  };
  mcnemar: AbMcNemarSummary;
  tasks: readonly AbTaskRow[];
}

function pctDelta(baseline: number, candidate: number): number | null {
  if (!Number.isFinite(baseline) || baseline === 0) return null;
  return ((candidate - baseline) / Math.abs(baseline)) * 100;
}

function pair(
  baseline: number,
  candidate: number,
  opts?: { asRate?: boolean },
): AbHeadlineMetricPair {
  const delta = candidate - baseline;
  return {
    baseline,
    candidate,
    delta,
    ...(opts?.asRate ? { deltaPp: delta * 100 } : {}),
    deltaPct: pctDelta(baseline, candidate),
  };
}

function totalTokensOf(report: EvalReport): number {
  const t = report.telemetryTotals;
  if (!t) return 0;
  return (t.inputTokens ?? 0) + (t.outputTokens ?? 0);
}

function cacheHitRateOf(report: EvalReport): number {
  return report.telemetryTotals?.cacheHitRate ?? 0;
}

/** Extract V30 ceiling totals from a report, defaulting each counter to 0. */
export function v30CeilingTotalsOf(report: EvalReport): V30CeilingTelemetry {
  const t = report.telemetryTotals;
  return {
    bestCheckpointRestores: t?.bestCheckpointRestores ?? 0,
    zeroEditGuardTriggers: t?.zeroEditGuardTriggers ?? 0,
    preFinishGateTriggers: t?.preFinishGateTriggers ?? 0,
    testHangKills: t?.testHangKills ?? 0,
    bashMutationEdits: t?.bashMutationEdits ?? 0,
  };
}

/** Extract X2 adoption totals from a report (zeros when absent). */
export function x2AdoptionTotalsOf(report: EvalReport): EvalX2AdoptionTotals {
  const raw = report.telemetryTotals?.x2Adoption;
  if (!raw) return emptyX2AdoptionTotals();
  return { ...raw };
}

/** Extract X5-B escalation totals from a report (zeros when absent). */
export function escalationTotalsOf(report: EvalReport): {
  escalationsAttempted: number;
  escalationsRecovered: number;
  escalationTokens: number;
} {
  const t = report.telemetryTotals;
  return {
    escalationsAttempted: t?.escalationsAttempted ?? 0,
    escalationsRecovered: t?.escalationsRecovered ?? 0,
    escalationTokens: t?.escalationTokens ?? 0,
  };
}

/** Extract X6 live-loop totals from a report, defaulting each counter to 0. */
export function x6LiveTotalsOf(report: EvalReport): X6LiveTelemetry {
  const t = report.telemetryTotals;
  if (!t) return emptyX6LiveTelemetry();
  return {
    adaptiveComped: t.adaptiveComped ?? 0,
    adaptiveCharsSaved: t.adaptiveCharsSaved ?? 0,
    oscillationBlocks: t.oscillationBlocks ?? 0,
    runtimeVerifyTriggers: t.runtimeVerifyTriggers ?? 0,
    symbolGraphPivots: t.symbolGraphPivots ?? 0,
    protectedFileReverts: t.protectedFileReverts ?? 0,
  };
}

/** Extract clean-context critic triggers (0 when absent / pre-X7-A). */
export function cleanContextCriticTriggersOf(report: EvalReport): number {
  return report.telemetryTotals?.cleanContextCriticTriggers ?? 0;
}

function failureCategoryOf(task: EvalTaskReport): FailureTaxonomy | null {
  return task.trajectoryClassification?.primary ?? task.failureTaxonomy ?? null;
}

function tokensOf(
  task: EvalTaskReport,
  kind: "input" | "output",
): number {
  if (!task.telemetry) return 0;
  return kind === "input"
    ? task.telemetry.inputTokens ?? 0
    : task.telemetry.outputTokens ?? 0;
}

export function classifyAbTaskOutcome(
  baselinePassed: boolean,
  candidatePassed: boolean,
): AbTaskOutcome {
  if (candidatePassed && !baselinePassed) return "candidate_won";
  if (baselinePassed && !candidatePassed) return "baseline_won";
  if (baselinePassed && candidatePassed) return "both_passed";
  return "both_failed";
}

export function computeMcNemarSummary(
  tasks: readonly AbTaskRow[],
): AbMcNemarSummary {
  let candidateOnlyPass = 0;
  let baselineOnlyPass = 0;
  let bothPass = 0;
  let bothFail = 0;
  for (const t of tasks) {
    switch (t.outcome) {
      case "candidate_won":
        candidateOnlyPass += 1;
        break;
      case "baseline_won":
        baselineOnlyPass += 1;
        break;
      case "both_passed":
        bothPass += 1;
        break;
      case "both_failed":
        bothFail += 1;
        break;
    }
  }
  return {
    candidateOnlyPass,
    baselineOnlyPass,
    bothPass,
    bothFail,
    netWins: candidateOnlyPass - baselineOnlyPass,
    pairedTasks: tasks.length,
  };
}

/**
 * Build a side-by-side A/B scorecard from two eval JSON reports.
 */
export function compareAbReports(
  baseline: EvalReport,
  candidate: EvalReport,
  opts?: { generatedAt?: string },
): AbCompareReport {
  const baselineById = new Map(baseline.tasks.map((t) => [t.taskId, t]));
  const candidateById = new Map(candidate.tasks.map((t) => [t.taskId, t]));
  const ids = [
    ...new Set([...baselineById.keys(), ...candidateById.keys()]),
  ].sort();

  const rows: AbTaskRow[] = [];
  for (const id of ids) {
    const b = baselineById.get(id);
    const c = candidateById.get(id);
    if (!b || !c) continue; // McNemar requires paired observations.
    const baselinePassed = b.passed;
    const candidatePassed = c.passed;
    rows.push({
      taskId: id,
      name: c.name || b.name || id,
      outcome: classifyAbTaskOutcome(baselinePassed, candidatePassed),
      baselinePassed,
      candidatePassed,
      baselineTurns: b.turns,
      candidateTurns: c.turns,
      baselineWallClockMs: b.durationMs,
      candidateWallClockMs: c.durationMs,
      baselineInputTokens: tokensOf(b, "input"),
      candidateInputTokens: tokensOf(c, "input"),
      baselineOutputTokens: tokensOf(b, "output"),
      candidateOutputTokens: tokensOf(c, "output"),
      baselineFailureCategory: failureCategoryOf(b),
      candidateFailureCategory: failureCategoryOf(c),
    });
  }

  const failureDelta = emptyTaxonomyCounts();
  for (const key of Object.keys(failureDelta) as FailureTaxonomy[]) {
    failureDelta[key] =
      (candidate.failureTaxonomyCounts[key] ?? 0) -
      (baseline.failureTaxonomyCounts[key] ?? 0);
  }

  return {
    schemaVersion: 1,
    generatedAt: opts?.generatedAt ?? new Date().toISOString(),
    baselineRunnerId: baseline.runnerId,
    candidateRunnerId: candidate.runnerId,
    headline: {
      passAt1: pair(baseline.passAt1, candidate.passAt1, { asRate: true }),
      totalTokens: pair(totalTokensOf(baseline), totalTokensOf(candidate)),
      wallClockMs: pair(baseline.totalDurationMs, candidate.totalDurationMs),
      avgTurns: pair(baseline.avgTurns, candidate.avgTurns),
      cacheHitRate: pair(cacheHitRateOf(baseline), cacheHitRateOf(candidate), {
        asRate: true,
      }),
      failureBreakdown: {
        baseline: { ...baseline.failureTaxonomyCounts },
        candidate: { ...candidate.failureTaxonomyCounts },
        delta: failureDelta,
      },
      v30Ceiling: {
        baseline: v30CeilingTotalsOf(baseline),
        candidate: v30CeilingTotalsOf(candidate),
      },
      x2Adoption: {
        baseline: x2AdoptionTotalsOf(baseline),
        candidate: x2AdoptionTotalsOf(candidate),
      },
      escalation: {
        baseline: escalationTotalsOf(baseline),
        candidate: escalationTotalsOf(candidate),
      },
      x6Live: {
        baseline: x6LiveTotalsOf(baseline),
        candidate: x6LiveTotalsOf(candidate),
      },
      cleanContextCriticTriggers: pair(
        cleanContextCriticTriggersOf(baseline),
        cleanContextCriticTriggersOf(candidate),
      ),
    },
    mcnemar: computeMcNemarSummary(rows),
    tasks: rows,
  };
}

function fmtPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}%`;
}

function fmtPp(n: number | undefined, digits = 1): string {
  if (n === undefined || !Number.isFinite(n)) return "n/a";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)} pp`;
}

function fmtNum(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "n/a";
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}

function outcomeLabel(outcome: AbTaskOutcome): string {
  switch (outcome) {
    case "candidate_won":
      return "Candidate Won";
    case "baseline_won":
      return "Baseline Won";
    case "both_passed":
      return "Both Passed";
    case "both_failed":
      return "Both Failed";
  }
}

/**
 * Render a crisp Markdown A/B scorecard.
 */
export function renderAbCompareMarkdown(report: AbCompareReport): string {
  const h = report.headline;
  const m = report.mcnemar;
  const lines: string[] = [];
  lines.push(`# A/B Eval Scorecard`);
  lines.push("");
  lines.push(`- **Baseline**: \`${report.baselineRunnerId}\``);
  lines.push(`- **Candidate**: \`${report.candidateRunnerId}\``);
  lines.push(`- **Generated**: ${report.generatedAt}`);
  lines.push(`- **Paired tasks**: ${m.pairedTasks}`);
  lines.push("");
  lines.push(`## Headline metrics`);
  lines.push("");
  lines.push(`| Metric | Baseline | Candidate | Δ |`);
  lines.push(`|---|---:|---:|---:|`);
  lines.push(
    `| Pass@1 | ${(h.passAt1.baseline * 100).toFixed(1)}% | ${(h.passAt1.candidate * 100).toFixed(1)}% | ${fmtPp(h.passAt1.deltaPp)} |`,
  );
  lines.push(
    `| Total tokens | ${fmtNum(h.totalTokens.baseline, 0)} | ${fmtNum(h.totalTokens.candidate, 0)} | ${fmtPct(h.totalTokens.deltaPct)} |`,
  );
  lines.push(
    `| Wall-clock (ms) | ${fmtNum(h.wallClockMs.baseline, 0)} | ${fmtNum(h.wallClockMs.candidate, 0)} | ${fmtPct(h.wallClockMs.deltaPct)} |`,
  );
  lines.push(
    `| Avg turns | ${fmtNum(h.avgTurns.baseline)} | ${fmtNum(h.avgTurns.candidate)} | ${fmtNum(h.avgTurns.delta)} |`,
  );
  lines.push(
    `| Cache hit rate | ${(h.cacheHitRate.baseline * 100).toFixed(1)}% | ${(h.cacheHitRate.candidate * 100).toFixed(1)}% | ${fmtPp(h.cacheHitRate.deltaPp)} |`,
  );
  lines.push("");
  lines.push(`## V30 ceiling telemetry`);
  lines.push("");
  lines.push(formatV30CeilingTelemetryLine(h.v30Ceiling.baseline, {
    label: "Baseline V30 ceiling",
  }));
  lines.push(formatV30CeilingTelemetryLine(h.v30Ceiling.candidate, {
    label: "Candidate V30 ceiling",
  }));
  lines.push("");
  lines.push(`## Escalation telemetry (X5-B)`);
  lines.push("");
  const esc = h.escalation;
  lines.push(`| Metric | Baseline | Candidate | Δ |`);
  lines.push(`|---|---:|---:|---:|`);
  lines.push(
    `| escalationsAttempted | ${fmtNum(esc.baseline.escalationsAttempted, 0)} | ${fmtNum(esc.candidate.escalationsAttempted, 0)} | ${fmtNum(esc.candidate.escalationsAttempted - esc.baseline.escalationsAttempted, 0)} |`,
  );
  lines.push(
    `| escalationsRecovered | ${fmtNum(esc.baseline.escalationsRecovered, 0)} | ${fmtNum(esc.candidate.escalationsRecovered, 0)} | ${fmtNum(esc.candidate.escalationsRecovered - esc.baseline.escalationsRecovered, 0)} |`,
  );
  lines.push(
    `| escalationTokens | ${fmtNum(esc.baseline.escalationTokens, 0)} | ${fmtNum(esc.candidate.escalationTokens, 0)} | ${fmtPct(pctDelta(esc.baseline.escalationTokens, esc.candidate.escalationTokens))} |`,
  );
  lines.push("");
  lines.push(`## X6 Live Telemetry`);
  lines.push("");
  lines.push(
    formatX6LiveTelemetryLine(h.x6Live.baseline, {
      label: "Baseline X6 Live Telemetry",
    }),
  );
  lines.push(
    formatX6LiveTelemetryLine(h.x6Live.candidate, {
      label: "Candidate X6 Live Telemetry",
    }),
  );
  lines.push("");
  lines.push(`## Clean context critic (X7-B)`);
  lines.push("");
  lines.push(`| Metric | Baseline | Candidate | Δ |`);
  lines.push(`|---|---:|---:|---:|`);
  lines.push(
    `| cleanContextCriticTriggers | ${fmtNum(h.cleanContextCriticTriggers.baseline, 0)} | ${fmtNum(h.cleanContextCriticTriggers.candidate, 0)} | ${fmtNum(h.cleanContextCriticTriggers.delta, 0)} |`,
  );
  lines.push("");
  lines.push(`## X2 adoption telemetry`);
  lines.push("");
  const x2 = h.x2Adoption;
  if (
    !hasX2AdoptionTotals(x2.baseline) &&
    !hasX2AdoptionTotals(x2.candidate)
  ) {
    lines.push(`_No x2Adoption counters in either report (pre-X3-B artifacts)._`);
  } else {
    lines.push(`| Metric | Baseline | Candidate | Δ |`);
    lines.push(`|---|---:|---:|---:|`);
    const sumRows: Array<{
      label: string;
      baseline: number;
      candidate: number;
    }> = [
      {
        label: "surgicalExactEdits",
        baseline: x2.baseline.surgicalExactEdits,
        candidate: x2.candidate.surgicalExactEdits,
      },
      {
        label: "surgicalFuzzyEdits",
        baseline: x2.baseline.surgicalFuzzyEdits,
        candidate: x2.candidate.surgicalFuzzyEdits,
      },
      {
        label: "surgicalAnchorEdits",
        baseline: x2.baseline.surgicalAnchorEdits,
        candidate: x2.candidate.surgicalAnchorEdits,
      },
      {
        label: "syntaxCheckRejections",
        baseline: x2.baseline.syntaxCheckRejections,
        candidate: x2.candidate.syntaxCheckRejections,
      },
      {
        label: "outputCompressions",
        baseline: x2.baseline.outputCompressions,
        candidate: x2.candidate.outputCompressions,
      },
    ];
    for (const row of sumRows) {
      const delta = row.candidate - row.baseline;
      const sign = delta > 0 ? "+" : "";
      lines.push(
        `| ${row.label} | ${row.baseline} | ${row.candidate} | ${sign}${delta} |`,
      );
    }
    const cacheB = x2CachePrefixStableRate(x2.baseline);
    const cacheC = x2CachePrefixStableRate(x2.candidate);
    const bootB = x2RepoBootstrapInjectedRate(x2.baseline);
    const bootC = x2RepoBootstrapInjectedRate(x2.candidate);
    const tokB = x2RepoBootstrapTokensAvg(x2.baseline);
    const tokC = x2RepoBootstrapTokensAvg(x2.candidate);
    lines.push(
      `| cachePrefixStable rate | ${(cacheB * 100).toFixed(1)}% | ${(cacheC * 100).toFixed(1)}% | ${fmtPp((cacheC - cacheB) * 100)} |`,
    );
    lines.push(
      `| repoBootstrapInjected rate | ${(bootB * 100).toFixed(1)}% | ${(bootC * 100).toFixed(1)}% | ${fmtPp((bootC - bootB) * 100)} |`,
    );
    lines.push(
      `| repoBootstrapTokens avg | ${fmtNum(tokB, 1)} | ${fmtNum(tokC, 1)} | ${fmtNum(tokC - tokB, 1)} |`,
    );
    lines.push("");
    lines.push(
      formatX2AdoptionTelemetryLine(x2.baseline, { label: "Baseline X2 adoption" }),
    );
    lines.push(
      formatX2AdoptionTelemetryLine(x2.candidate, {
        label: "Candidate X2 adoption",
      }),
    );
  }
  lines.push("");
  lines.push(`## AG-14 failure breakdown`);
  lines.push("");
  lines.push(`| Taxonomy | Baseline | Candidate | Δ |`);
  lines.push(`|---|---:|---:|---:|`);
  const buckets = Object.keys(h.failureBreakdown.baseline) as FailureTaxonomy[];
  let anyFail = false;
  for (const key of buckets) {
    const b = h.failureBreakdown.baseline[key] ?? 0;
    const c = h.failureBreakdown.candidate[key] ?? 0;
    const d = h.failureBreakdown.delta[key] ?? 0;
    if (b === 0 && c === 0) continue;
    anyFail = true;
    const sign = d > 0 ? "+" : "";
    lines.push(`| \`${key}\` | ${b} | ${c} | ${sign}${d} |`);
  }
  if (!anyFail) {
    lines.push(`| _(none)_ | 0 | 0 | 0 |`);
  }
  lines.push("");
  lines.push(`## McNemar paired win/loss`);
  lines.push("");
  lines.push(`| Cell | Count |`);
  lines.push(`|---|---:|`);
  lines.push(`| Candidate Won (baseline fail → candidate pass) | ${m.candidateOnlyPass} |`);
  lines.push(`| Baseline Won (baseline pass → candidate fail) | ${m.baselineOnlyPass} |`);
  lines.push(`| Both Passed | ${m.bothPass} |`);
  lines.push(`| Both Failed | ${m.bothFail} |`);
  lines.push(`| **Net candidate wins** | **${m.netWins}** |`);
  lines.push("");
  lines.push(`## Per-task matrix`);
  lines.push("");
  lines.push(
    `| Task | Outcome | Baseline | Candidate | Turns (b→c) | Wall-clock ms (b→c) |`,
  );
  lines.push(`|---|---|:---:|:---:|---:|---:|`);
  for (const t of report.tasks) {
    lines.push(
      `| \`${t.taskId}\` | ${outcomeLabel(t.outcome)} | ${t.baselinePassed ? "PASS" : "FAIL"} | ${t.candidatePassed ? "PASS" : "FAIL"} | ${t.baselineTurns}→${t.candidateTurns} | ${t.baselineWallClockMs}→${t.candidateWallClockMs} |`,
    );
  }
  lines.push("");
  return `${lines.join("\n").trimEnd()}\n`;
}

export function abOutcomeDisplayLabel(outcome: AbTaskOutcome): string {
  return outcomeLabel(outcome);
}
