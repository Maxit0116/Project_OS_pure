import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { emptyTaxonomyCounts } from "./grader.js";
import {
  evaluateRegressionGate,
  renderFailureDistributionMarkdown,
  renderRegressionGateMarkdown,
} from "./gate.js";
import {
  cacheHitRate,
  emptyVerifierMetrics,
  formatV30CeilingTelemetryLine,
  hasV30CeilingTelemetry,
  mergeVerifierMetrics,
} from "./telemetry.js";
import type {
  EvalGradeResult,
  EvalReport,
  EvalTaskDefinition,
  EvalTaskReport,
  FailureTaxonomy,
  RegressionGateThresholds,
  ReportComparison,
  TrajectoryFailureDistribution,
} from "./types.js";
import {
  accumulateX2AdoptionTotals,
  emptyX2AdoptionTotals,
  formatX2AdoptionTelemetryLine,
  hasX2AdoptionTotals,
  mergeX3AdoptionTelemetry,
  type EvalX3AdoptionTelemetry,
} from "./x2-adoption-telemetry.js";
import {
  formatX6LiveTelemetryLine,
  hasX6LiveTelemetry,
} from "./x6-live-telemetry.js";

export function buildReport(input: {
  runnerId: string;
  tasks: readonly EvalTaskDefinition[];
  grades: readonly EvalGradeResult[];
  generatedAt?: string;
  /** k for Pass@k (default 1; single-attempt suites → passAtK === passAt1). */
  passAtKValue?: number;
  failureDistribution?: TrajectoryFailureDistribution;
  /** X10-D: suite abort after provider quota / auth error. */
  abortedDueToQuota?: boolean;
}): EvalReport {
  const byId = new Map(input.grades.map((g) => [g.taskId, g]));
  const taskReports: EvalTaskReport[] = input.tasks.map((task) => {
    const grade = byId.get(task.id);
    if (!grade) {
      throw new Error(`Missing grade for task ${task.id}`);
    }
    const primary =
      grade.trajectoryClassification?.primary ?? grade.failureTaxonomy;
    const invalidDueToQuota =
      grade.invalidDueToQuota === true || primary === "provider_quota_error";
    return {
      ...grade,
      name: task.name,
      prompt: task.prompt,
      ...(invalidDueToQuota ? { invalidDueToQuota: true } : {}),
    };
  });

  const passed = taskReports.filter((t) => t.passed).length;
  const failed = taskReports.length - passed;
  const invalidDueToQuotaCount = taskReports.filter(
    (t) => t.invalidDueToQuota === true,
  ).length;
  const totalTurns = taskReports.reduce((sum, t) => sum + t.turns, 0);
  const totalDurationMs = taskReports.reduce((sum, t) => sum + t.durationMs, 0);
  const taxonomy = emptyTaxonomyCounts();
  for (const t of taskReports) {
    // Prefer trajectory classifier primary when present.
    const bucket = t.trajectoryClassification?.primary ?? t.failureTaxonomy;
    if (bucket) {
      taxonomy[bucket] += 1;
    }
  }

  const total = taskReports.length;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalCostUsd = 0;
  let promptCacheHitTokens = 0;
  let cacheReadTokens = 0;
  let escalatedTasks = 0;
  let escalationRecoveredTasks = 0;
  let escalationsAttempted = 0;
  let escalationsRecovered = 0;
  let escalationTokens = 0;
  let exploreCalls = 0;
  let subagentTokens = 0;
  let zeroDiffNudgesTriggered = 0;
  let deadEndBreakerTriggers = 0;
  let deadEndRollbacks = 0;
  let rollbackBackend: "git" | "snapshot" | "disabled" | undefined;
  let behavioralNudges = 0;
  let compactedToolOutputs = 0;
  let compactedCharsSaved = 0;
  let rollbackDiagnosisUsed = 0;
  let crossFileDiagnosticsSurfaced = 0;
  let importCycleDiagnosticsSurfaced = 0;
  let bestCheckpointRestores = 0;
  let zeroEditGuardTriggers = 0;
  let preFinishGateTriggers = 0;
  let testHangKills = 0;
  let bashMutationEdits = 0;
  let cleanContextCriticTriggers = 0;
  let hasCleanContextCritic = false;
  let adaptiveComped = 0;
  let adaptiveCharsSaved = 0;
  let oscillationBlocks = 0;
  let runtimeVerifyTriggers = 0;
  let symbolGraphPivots = 0;
  let protectedFileReverts = 0;
  let specVerifierTotals = { checks: 0, catches: 0, repairs: 0 };
  let hasExploreTelemetry = false;
  let hasZeroDiffTelemetry = false;
  let hasV21Telemetry = false;
  let hasCompactionTelemetry = false;
  let hasV29Telemetry = false;
  let hasV30Telemetry = false;
  let hasX6Live = false;
  let hasX2AdoptionTelemetry = false;
  let x2AdoptionTotals = emptyX2AdoptionTotals();
  let x3AdoptionTotals: EvalX3AdoptionTelemetry | undefined;
  let tasksWithTelemetry = 0;
  let verifierTotals = emptyVerifierMetrics();
  let hasVerifierMetrics = false;
  for (const t of taskReports) {
    if (!t.telemetry) continue;
    tasksWithTelemetry += 1;
    inputTokens += t.telemetry.inputTokens ?? 0;
    outputTokens += t.telemetry.outputTokens ?? 0;
    totalCostUsd += t.telemetry.totalCostUsd ?? 0;
    promptCacheHitTokens += t.telemetry.promptCacheHitTokens ?? 0;
    cacheReadTokens +=
      t.telemetry.cacheReadTokens ?? t.telemetry.promptCacheHitTokens ?? 0;
    if (t.telemetry.escalated === true) escalatedTasks += 1;
    if (t.telemetry.escalationRecovered === true) {
      escalationRecoveredTasks += 1;
    }
    escalationsAttempted += t.telemetry.escalationsAttempted ?? 0;
    escalationsRecovered += t.telemetry.escalationsRecovered ?? 0;
    escalationTokens += t.telemetry.escalationTokens ?? 0;
    if (
      t.telemetry.exploreCalls !== undefined ||
      t.telemetry.subagentTokens !== undefined
    ) {
      hasExploreTelemetry = true;
      exploreCalls += t.telemetry.exploreCalls ?? 0;
      subagentTokens += t.telemetry.subagentTokens ?? 0;
    }
    if (t.telemetry.zeroDiffNudgesTriggered !== undefined) {
      hasZeroDiffTelemetry = true;
      zeroDiffNudgesTriggered += t.telemetry.zeroDiffNudgesTriggered;
    }
    if (
      t.telemetry.compactedToolOutputs !== undefined ||
      t.telemetry.compactedCharsSaved !== undefined
    ) {
      hasCompactionTelemetry = true;
      compactedToolOutputs += t.telemetry.compactedToolOutputs ?? 0;
      compactedCharsSaved += t.telemetry.compactedCharsSaved ?? 0;
    }
    if (
      t.telemetry.rollbackDiagnosisUsed !== undefined ||
      t.telemetry.crossFileDiagnosticsSurfaced !== undefined ||
      t.telemetry.importCycleDiagnosticsSurfaced !== undefined
    ) {
      hasV29Telemetry = true;
      if (t.telemetry.rollbackDiagnosisUsed === true) {
        rollbackDiagnosisUsed += 1;
      }
      crossFileDiagnosticsSurfaced +=
        t.telemetry.crossFileDiagnosticsSurfaced ?? 0;
      importCycleDiagnosticsSurfaced +=
        t.telemetry.importCycleDiagnosticsSurfaced ?? 0;
    }
    if (hasV30CeilingTelemetry(t.telemetry)) {
      hasV30Telemetry = true;
      bestCheckpointRestores += t.telemetry.bestCheckpointRestores ?? 0;
      zeroEditGuardTriggers += t.telemetry.zeroEditGuardTriggers ?? 0;
      preFinishGateTriggers += t.telemetry.preFinishGateTriggers ?? 0;
      testHangKills += t.telemetry.testHangKills ?? 0;
      bashMutationEdits += t.telemetry.bashMutationEdits ?? 0;
    }
    if (t.telemetry.cleanContextCriticTriggers !== undefined) {
      hasCleanContextCritic = true;
      cleanContextCriticTriggers +=
        t.telemetry.cleanContextCriticTriggers ?? 0;
    }
    if (hasX6LiveTelemetry(t.telemetry)) {
      hasX6Live = true;
      adaptiveComped += t.telemetry.adaptiveComped ?? 0;
      adaptiveCharsSaved += t.telemetry.adaptiveCharsSaved ?? 0;
      oscillationBlocks += t.telemetry.oscillationBlocks ?? 0;
      runtimeVerifyTriggers += t.telemetry.runtimeVerifyTriggers ?? 0;
      symbolGraphPivots += t.telemetry.symbolGraphPivots ?? 0;
      protectedFileReverts += t.telemetry.protectedFileReverts ?? 0;
    }
    if (t.telemetry.x2Adoption) {
      hasX2AdoptionTelemetry = true;
      accumulateX2AdoptionTotals(x2AdoptionTotals, t.telemetry.x2Adoption);
    }
    if (t.telemetry.x3Adoption) {
      x3AdoptionTotals = mergeX3AdoptionTelemetry(
        x3AdoptionTotals,
        t.telemetry.x3Adoption,
      );
    }
    if (
      t.telemetry.deadEndBreakerTriggers !== undefined ||
      t.telemetry.deadEndRollbacks !== undefined ||
      t.telemetry.rollbackBackend !== undefined ||
      t.telemetry.behavioralNudges !== undefined ||
      t.telemetry.specVerifier !== undefined
    ) {
      hasV21Telemetry = true;
      deadEndBreakerTriggers += t.telemetry.deadEndBreakerTriggers ?? 0;
      deadEndRollbacks += t.telemetry.deadEndRollbacks ?? 0;
      if (t.telemetry.rollbackBackend !== undefined) {
        rollbackBackend = t.telemetry.rollbackBackend;
      }
      behavioralNudges += t.telemetry.behavioralNudges ?? 0;
      if (t.telemetry.specVerifier) {
        specVerifierTotals.checks += t.telemetry.specVerifier.checks;
        specVerifierTotals.catches += t.telemetry.specVerifier.catches;
        specVerifierTotals.repairs += t.telemetry.specVerifier.repairs;
      }
    }
    if (t.telemetry.verifierMetrics) {
      hasVerifierMetrics = true;
      verifierTotals = mergeVerifierMetrics(
        verifierTotals,
        t.telemetry.verifierMetrics,
      );
    }
  }

  // X10-D: exclude invalid_due_to_quota from capability Pass@1 denominator.
  const scoredTotal = total - invalidDueToQuotaCount;
  const passAt1 = scoredTotal <= 0 ? 0 : passed / scoredTotal;
  const passAtKValue = input.passAtKValue ?? 1;
  // Single-attempt suite: Pass@k collapses to Pass@1 for k >= 1.
  const passAtK = passAt1;

  return {
    schemaVersion: 2,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    runnerId: input.runnerId,
    total,
    passed,
    failed,
    passAt1,
    passAtK,
    passAtKValue,
    totalTurns,
    totalDurationMs,
    avgTurns: total === 0 ? 0 : totalTurns / total,
    avgDurationMs: total === 0 ? 0 : totalDurationMs / total,
    failureTaxonomyCounts: taxonomy,
    tasks: taskReports,
    ...(invalidDueToQuotaCount > 0
      ? { invalidDueToQuotaCount }
      : {}),
    ...(input.abortedDueToQuota ? { abortedDueToQuota: true } : {}),
    ...(tasksWithTelemetry > 0
      ? {
          telemetryTotals: {
            inputTokens,
            outputTokens,
            totalTokens: inputTokens + outputTokens,
            totalCostUsd,
            tasksWithTelemetry,
            promptCacheHitTokens,
            cacheReadTokens:
              cacheReadTokens > 0 ? cacheReadTokens : promptCacheHitTokens,
            cacheHitRate: cacheHitRate(inputTokens, promptCacheHitTokens),
            verifierMetrics: hasVerifierMetrics
              ? verifierTotals
              : emptyVerifierMetrics(),
            ...(hasExploreTelemetry ? { exploreCalls, subagentTokens } : {}),
            ...(hasZeroDiffTelemetry ? { zeroDiffNudgesTriggered } : {}),
            ...(hasV21Telemetry
              ? {
                  deadEndBreakerTriggers,
                  deadEndRollbacks,
                  ...(rollbackBackend !== undefined ? { rollbackBackend } : {}),
                  behavioralNudges,
                  specVerifier: { ...specVerifierTotals },
                }
              : {}),
            ...(hasCompactionTelemetry
              ? { compactedToolOutputs, compactedCharsSaved }
              : {}),
            ...(hasV29Telemetry
              ? {
                  rollbackDiagnosisUsed,
                  crossFileDiagnosticsSurfaced,
                  importCycleDiagnosticsSurfaced,
                }
              : {}),
            ...(hasV30Telemetry
              ? {
                  bestCheckpointRestores,
                  zeroEditGuardTriggers,
                  preFinishGateTriggers,
                  testHangKills,
                  bashMutationEdits,
                }
              : {}),
            ...(hasCleanContextCritic
              ? { cleanContextCriticTriggers: cleanContextCriticTriggers ?? 0 }
              : {}),
            ...(hasX6Live
              ? {
                  adaptiveComped,
                  adaptiveCharsSaved,
                  oscillationBlocks,
                  runtimeVerifyTriggers,
                  symbolGraphPivots,
                  protectedFileReverts,
                }
              : {}),
            ...(hasX2AdoptionTelemetry && hasX2AdoptionTotals(x2AdoptionTotals)
              ? { x2Adoption: { ...x2AdoptionTotals } }
              : {}),
            ...(x3AdoptionTotals ? { x3Adoption: { ...x3AdoptionTotals } } : {}),
            ...(escalatedTasks > 0 ||
            escalationRecoveredTasks > 0 ||
            escalationsAttempted > 0 ||
            escalationsRecovered > 0 ||
            escalationTokens > 0
              ? {
                  escalatedTasks,
                  escalationRecoveredTasks,
                  escalationsAttempted,
                  escalationsRecovered,
                  escalationTokens,
                }
              : {}),
          },
        }
      : {}),
    ...(input.failureDistribution
      ? { failureDistribution: input.failureDistribution }
      : {}),
  };
}

export function renderMarkdownReport(report: EvalReport): string {
  const lines: string[] = [];
  lines.push(`# Agent Eval Report`);
  lines.push("");
  lines.push(`- **Runner**: \`${report.runnerId}\``);
  lines.push(`- **Generated**: ${report.generatedAt}`);
  const scoredDenom =
    report.total - (report.invalidDueToQuotaCount ?? 0);
  lines.push(
    `- **Pass@1**: ${(report.passAt1 * 100).toFixed(1)}% (${report.passed}/${scoredDenom}` +
      (report.invalidDueToQuotaCount
        ? `; ${report.invalidDueToQuotaCount} invalid_due_to_quota excluded`
        : "") +
      `)`,
  );
  lines.push(
    `- **Pass@k** (k=${report.passAtKValue ?? 1}): ${((report.passAtK ?? report.passAt1) * 100).toFixed(1)}%`,
  );
  if (report.invalidDueToQuotaCount && report.invalidDueToQuotaCount > 0) {
    lines.push(
      `- **invalid_due_to_quota**: ${report.invalidDueToQuotaCount}` +
        (report.abortedDueToQuota ? " (suite fail-fast abort armed)" : ""),
    );
  }
  if (report.abortedDueToQuota) {
    lines.push(
      `- **abortedDueToQuota**: true — remaining tasks skipped after provider_quota_error`,
    );
  }
  lines.push(`- **Avg turns**: ${report.avgTurns.toFixed(2)}`);
  lines.push(`- **Avg duration**: ${report.avgDurationMs.toFixed(0)} ms`);
  if (report.telemetryTotals) {
    const tel = report.telemetryTotals;
    lines.push(
      `- **Telemetry**: ${tel.inputTokens} in / ${tel.outputTokens} out` +
        ` (total ${tel.totalTokens ?? tel.inputTokens + tel.outputTokens}) tokens` +
        (tel.totalCostUsd > 0 ? `, ~$${tel.totalCostUsd.toFixed(4)}` : "") +
        ` across ${tel.tasksWithTelemetry} task(s)`,
    );
    lines.push(
      `- **Prompt cache**: ${tel.cacheReadTokens ?? tel.promptCacheHitTokens ?? 0} hit tokens` +
        ` (hit rate ${(((tel.cacheHitRate ?? 0) as number) * 100).toFixed(1)}%)`,
    );
    if (
      (tel.escalatedTasks ?? 0) > 0 ||
      (tel.escalationRecoveredTasks ?? 0) > 0 ||
      (tel.escalationsAttempted ?? 0) > 0 ||
      (tel.escalationTokens ?? 0) > 0
    ) {
      lines.push(
        `- **Escalation**: escalated=${tel.escalatedTasks ?? 0},` +
          ` recovered=${tel.escalationRecoveredTasks ?? 0},` +
          ` attempted=${tel.escalationsAttempted ?? 0},` +
          ` recoveredCount=${tel.escalationsRecovered ?? 0},` +
          ` tokens=${tel.escalationTokens ?? 0}`,
      );
    }
    const vm = tel.verifierMetrics;
    if (vm) {
      lines.push(
        `- **Verifier**: checks=${vm.checksRun}, failuresCaught=${vm.failuresCaught},` +
          ` repairsSucceeded=${vm.repairsSucceeded}, tscSkipped=${vm.tscSkippedCount}` +
          (vm.skippedReason ? ` (${vm.skippedReason})` : ""),
      );
    }
    if (
      tel.exploreCalls !== undefined ||
      tel.subagentTokens !== undefined ||
      tel.zeroDiffNudgesTriggered !== undefined
    ) {
      lines.push(
        `- **Path C V14-1**: exploreCalls=${tel.exploreCalls ?? 0},` +
          ` subagentTokens=${tel.subagentTokens ?? 0},` +
          ` zeroDiffNudges=${tel.zeroDiffNudgesTriggered ?? 0}`,
      );
    }
    if (
      tel.deadEndBreakerTriggers !== undefined ||
      tel.deadEndRollbacks !== undefined ||
      tel.rollbackBackend !== undefined ||
      tel.behavioralNudges !== undefined ||
      tel.specVerifier !== undefined
    ) {
      const sv = tel.specVerifier;
      lines.push(
        `- **Path C V21/V24/V26**: deadEndBreakerTriggers=${tel.deadEndBreakerTriggers ?? 0},` +
          ` deadEndRollbacks=${tel.deadEndRollbacks ?? 0},` +
          ` rollbackBackend=${tel.rollbackBackend ?? "n/a"},` +
          ` behavioralNudges=${tel.behavioralNudges ?? 0},` +
          ` specVerifier checks=${sv?.checks ?? 0} catches=${sv?.catches ?? 0} repairs=${sv?.repairs ?? 0}`,
      );
    }
    if (
      tel.compactedToolOutputs !== undefined ||
      tel.compactedCharsSaved !== undefined
    ) {
      lines.push(
        `- **Path C V27 compaction**: compactedToolOutputs=${tel.compactedToolOutputs ?? 0},` +
          ` compactedCharsSaved=${tel.compactedCharsSaved ?? 0}`,
      );
    }
    if (
      tel.rollbackDiagnosisUsed !== undefined ||
      tel.crossFileDiagnosticsSurfaced !== undefined ||
      tel.importCycleDiagnosticsSurfaced !== undefined
    ) {
      lines.push(
        `- **Path C V29 diagnostics**: rollbackDiagnosisUsed=${tel.rollbackDiagnosisUsed ?? 0},` +
          ` crossFileDiagnosticsSurfaced=${tel.crossFileDiagnosticsSurfaced ?? 0},` +
          ` importCycleDiagnosticsSurfaced=${tel.importCycleDiagnosticsSurfaced ?? 0}`,
      );
    }
    if (hasV30CeilingTelemetry(tel)) {
      lines.push(formatV30CeilingTelemetryLine(tel));
    }
    if (tel.cleanContextCriticTriggers !== undefined) {
      lines.push(
        `- **Clean context critic**: cleanContextCriticTriggers=${tel.cleanContextCriticTriggers ?? 0}`,
      );
    }
    if (hasX6LiveTelemetry(tel)) {
      lines.push(formatX6LiveTelemetryLine(tel));
    }
    if (hasX2AdoptionTotals(tel.x2Adoption)) {
      lines.push(formatX2AdoptionTelemetryLine(tel.x2Adoption));
    }
  }
  lines.push("");
  lines.push(`## Failure taxonomy`);
  lines.push("");
  lines.push(`| Taxonomy | Count |`);
  lines.push(`|---|---:|`);
  for (const [key, count] of Object.entries(report.failureTaxonomyCounts) as Array<
    [FailureTaxonomy, number]
  >) {
    if (count > 0) lines.push(`| \`${key}\` | ${count} |`);
  }
  if (report.failed === 0) {
    lines.push(`| _(none)_ | 0 |`);
  }
  lines.push("");

  if (report.failureDistribution) {
    lines.push(renderFailureDistributionMarkdown(report.failureDistribution).trimEnd());
    lines.push("");
  }

  lines.push(`## Tasks`);
  lines.push("");
  for (const task of report.tasks) {
    const mark = task.passed
      ? "PASS"
      : task.invalidDueToQuota
        ? "INVALID (quota)"
        : "FAIL";
    lines.push(`### \`${task.taskId}\` — ${mark}`);
    lines.push("");
    lines.push(`- Category: \`${task.category}\``);
    lines.push(`- Turns: ${task.turns}`);
    if (task.invalidDueToQuota) {
      lines.push(`- **invalid_due_to_quota**: true`);
      lines.push(`- Taxonomy: \`provider_quota_error\``);
    }
    if (task.stopReason) {
      lines.push(`- Stop reason: \`${task.stopReason}\``);
    }
    if (task.totalTurnsAcrossAttempts !== undefined) {
      lines.push(
        `- Total turns across attempts: ${task.totalTurnsAcrossAttempts}`,
      );
    }
    if (task.bestOfN) {
      const bon = task.bestOfN;
      lines.push(
        `- Best-of-N: maxAttempts=${bon.maxAttempts}, attemptsRun=${bon.attemptsRun}, ` +
          `escalated=${bon.escalated}, winnerIndex=${bon.winnerIndex}, ` +
          `winnerPassed=${bon.winnerPassed}, rescued=${bon.rescued}`,
      );
    }
    lines.push(`- Duration: ${task.durationMs} ms`);
    if (!task.passed) {
      if (!task.invalidDueToQuota) {
        const primary =
          task.trajectoryClassification?.primary ?? task.failureTaxonomy;
        lines.push(`- Taxonomy: \`${primary}\``);
      }
      if (task.trajectoryClassification) {
        const tc = task.trajectoryClassification;
        if (tc.allBuckets.length > 1) {
          lines.push(
            `- All buckets: ${tc.allBuckets.map((b) => `\`${b}\``).join(", ")}`,
          );
        }
        lines.push(`- Fix hint: ${tc.fixHint}`);
        lines.push(`- Diagnostic: ${tc.diagnosticExcerpt}`);
      }
      for (const reason of task.reasons) {
        lines.push(`- Reason: ${reason}`);
      }
    }
    if (task.telemetry) {
      const tel = task.telemetry;
      if (tel.promptCacheHitTokens !== undefined || tel.cacheHitRate !== undefined) {
        lines.push(
          `- Prompt cache: ${tel.promptCacheHitTokens ?? 0} hits` +
            ` (rate ${(((tel.cacheHitRate ?? 0) as number) * 100).toFixed(1)}%)`,
        );
      }
      if (tel.verifierMetrics) {
        const vm = tel.verifierMetrics;
        lines.push(
          `- Verifier: checks=${vm.checksRun}, failuresCaught=${vm.failuresCaught},` +
            ` repairsSucceeded=${vm.repairsSucceeded}, tscSkipped=${vm.tscSkippedCount}`,
        );
      }
      if (
        tel.deadEndBreakerTriggers !== undefined ||
        tel.deadEndRollbacks !== undefined ||
        tel.rollbackBackend !== undefined ||
        tel.behavioralNudges !== undefined ||
        tel.specVerifier !== undefined
      ) {
        const sv = tel.specVerifier;
        lines.push(
          `- V21/V24/V26: deadEndBreakerTriggers=${tel.deadEndBreakerTriggers ?? 0},` +
            ` deadEndRollbacks=${tel.deadEndRollbacks ?? 0},` +
            ` rollbackBackend=${tel.rollbackBackend ?? "n/a"},` +
            ` behavioralNudges=${tel.behavioralNudges ?? 0},` +
            ` specVerifier checks=${sv?.checks ?? 0} catches=${sv?.catches ?? 0} repairs=${sv?.repairs ?? 0}`,
        );
      }
      if (
        tel.compactedToolOutputs !== undefined ||
        tel.compactedCharsSaved !== undefined
      ) {
        lines.push(
          `- V27 compaction: compactedToolOutputs=${tel.compactedToolOutputs ?? 0},` +
            ` compactedCharsSaved=${tel.compactedCharsSaved ?? 0}`,
        );
      }
      if (
        tel.rollbackDiagnosisUsed !== undefined ||
        tel.crossFileDiagnosticsSurfaced !== undefined ||
        tel.importCycleDiagnosticsSurfaced !== undefined
      ) {
        lines.push(
          `- V29 diagnostics: rollbackDiagnosisUsed=${tel.rollbackDiagnosisUsed === true ? "true" : "false"},` +
            ` crossFileDiagnosticsSurfaced=${tel.crossFileDiagnosticsSurfaced ?? 0},` +
            ` importCycleDiagnosticsSurfaced=${tel.importCycleDiagnosticsSurfaced ?? 0}`,
        );
      }
      if (hasV30CeilingTelemetry(tel)) {
        lines.push(
          formatV30CeilingTelemetryLine(tel, { label: "V30 ceiling" }),
        );
      }
      if (tel.cleanContextCriticTriggers !== undefined) {
        lines.push(
          `- cleanContextCriticTriggers=${tel.cleanContextCriticTriggers ?? 0}`,
        );
      }
      if (hasX6LiveTelemetry(tel)) {
        lines.push(
          formatX6LiveTelemetryLine(tel, { label: "X6 Live Telemetry" }),
        );
      }
    }
    if (task.changedPaths.length > 0) {
      lines.push(`- Changed: ${task.changedPaths.map((p) => `\`${p}\``).join(", ")}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function writeReports(outputDir: string, report: EvalReport): {
  jsonPath: string;
  mdPath: string;
} {
  const jsonPath = join(outputDir, "eval-report.json");
  const mdPath = join(outputDir, "eval-report.md");
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  writeFileSync(mdPath, renderMarkdownReport(report), "utf8");
  return { jsonPath, mdPath };
}

function taxonomyDelta(
  baseline: Readonly<Record<FailureTaxonomy, number>>,
  candidate: Readonly<Record<FailureTaxonomy, number>>,
): Record<FailureTaxonomy, number> {
  const out = emptyTaxonomyCounts();
  for (const key of Object.keys(out) as FailureTaxonomy[]) {
    out[key] = (candidate[key] ?? 0) - (baseline[key] ?? 0);
  }
  return out;
}

/**
 * Baseline vs candidate comparison for iterative V1→V2→V3→V4 gates.
 */
export function compareReports(
  baseline: EvalReport,
  candidate: EvalReport,
  thresholds?: RegressionGateThresholds,
): ReportComparison {
  const baselineById = new Map(baseline.tasks.map((t) => [t.taskId, t]));
  const candidateById = new Map(candidate.tasks.map((t) => [t.taskId, t]));
  const ids = [...new Set([...baselineById.keys(), ...candidateById.keys()])].sort();

  const regressions: string[] = [];
  const improvements: string[] = [];
  for (const id of ids) {
    const b = baselineById.get(id);
    const c = candidateById.get(id);
    if (b?.passed && c && !c.passed) regressions.push(id);
    if (b && !b.passed && c?.passed) improvements.push(id);
  }

  const avg = (report: EvalReport, pick: "turns" | "durationMs"): number => {
    if (report.tasks.length === 0) return 0;
    const sum = report.tasks.reduce(
      (s, t) => s + (pick === "turns" ? t.turns : t.durationMs),
      0,
    );
    return sum / report.tasks.length;
  };

  const taxonomyEntries = Object.entries(candidate.failureTaxonomyCounts) as Array<
    [FailureTaxonomy, number]
  >;
  const topFailureTaxonomy = taxonomyEntries
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([taxonomy, count]) => ({ taxonomy, count }));

  const baselinePassAtK = baseline.passAtK ?? baseline.passAt1;
  const candidatePassAtK = candidate.passAtK ?? candidate.passAt1;

  const partial: ReportComparison = {
    baselineRunnerId: baseline.runnerId,
    candidateRunnerId: candidate.runnerId,
    baselinePassAt1: baseline.passAt1,
    candidatePassAt1: candidate.passAt1,
    passAt1Delta: candidate.passAt1 - baseline.passAt1,
    baselinePassAtK,
    candidatePassAtK,
    passAtKDelta: candidatePassAtK - baselinePassAtK,
    regressions,
    improvements,
    turnCountDelta: avg(candidate, "turns") - avg(baseline, "turns"),
    durationDeltaMs: avg(candidate, "durationMs") - avg(baseline, "durationMs"),
    topFailureTaxonomy,
    failureTaxonomyDelta: taxonomyDelta(
      baseline.failureTaxonomyCounts,
      candidate.failureTaxonomyCounts,
    ),
    gatePass: true,
    gateReasons: [],
  };

  const gate = evaluateRegressionGate({
    baseline,
    candidate,
    comparison: partial,
    ...(thresholds !== undefined ? { thresholds } : {}),
  });

  return {
    ...partial,
    gatePass: gate.passed,
    gateReasons: gate.reasons,
    gate,
  };
}

export function renderComparisonMarkdown(comparison: ReportComparison): string {
  if (comparison.gate) {
    // Prefer the richer gate table when gate evaluation is attached.
    // Callers that have baseline/candidate reports should use renderGateReportMarkdown.
  }

  const lines: string[] = [
    `# Eval Comparison`,
    "",
    `- Baseline: \`${comparison.baselineRunnerId}\` Pass@1 ${(comparison.baselinePassAt1 * 100).toFixed(1)}%`,
    `- Candidate: \`${comparison.candidateRunnerId}\` Pass@1 ${(comparison.candidatePassAt1 * 100).toFixed(1)}%`,
    `- Pass@1 Δ: ${(comparison.passAt1Delta * 100).toFixed(1)} pp`,
    `- Pass@k Δ: ${(comparison.passAtKDelta * 100).toFixed(1)} pp`,
    `- Turn Δ: ${comparison.turnCountDelta.toFixed(2)}`,
    `- Duration Δ: ${comparison.durationDeltaMs.toFixed(0)} ms`,
    `- Gate: ${comparison.gatePass ? "PASS" : "FAIL"}`,
    "",
    `## Regressions`,
    "",
  ];
  if (comparison.regressions.length === 0) {
    lines.push(`_(none)_`);
  } else {
    for (const id of comparison.regressions) lines.push(`- \`${id}\``);
  }
  lines.push("", `## Improvements`, "");
  if (comparison.improvements.length === 0) {
    lines.push(`_(none)_`);
  } else {
    for (const id of comparison.improvements) lines.push(`- \`${id}\``);
  }
  lines.push("", `## Top failure taxonomy (candidate)`, "");
  if (comparison.topFailureTaxonomy.length === 0) {
    lines.push(`_(none)_`);
  } else {
    for (const row of comparison.topFailureTaxonomy) {
      lines.push(`- \`${row.taxonomy}\`: ${row.count}`);
    }
  }
  if (comparison.gateReasons.length > 0) {
    lines.push("", `## Gate violations`, "");
    for (const reason of comparison.gateReasons) {
      lines.push(`- ${reason}`);
    }
  }
  lines.push("");
  return `${lines.join("\n").trimEnd()}\n`;
}

/** Full gate Markdown using baseline + candidate reports. */
export function renderGateReportMarkdown(input: {
  baseline: EvalReport;
  candidate: EvalReport;
  comparison: ReportComparison;
}): string {
  const gate = input.comparison.gate;
  if (!gate) {
    return renderComparisonMarkdown(input.comparison);
  }
  return renderRegressionGateMarkdown({
    comparison: input.comparison,
    gate,
    baseline: input.baseline,
    candidate: input.candidate,
  });
}

export function writeJsonReport(path: string, report: unknown): void {
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

export function writeMarkdownReport(path: string, markdown: string): void {
  writeFileSync(path, markdown.endsWith("\n") ? markdown : `${markdown}\n`, "utf8");
}
