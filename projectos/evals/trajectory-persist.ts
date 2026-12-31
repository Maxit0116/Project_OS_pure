/**
 * Path C V15 consolidation — optional eval CLI bridge into TrajectoryStore.
 *
 * Maps graded eval tasks + run traces into sanitized CodingTrajectoryRecord
 * entries. Opt-in only (`--save-trajectories <dir>`); default CI paths stay
 * untouched.
 */
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { computeEffectiveTokens } from "../services/agent-tool-loop/effective-token-budget.js";
import {
  TrajectoryStore,
  type CodingTrajectoryRecord,
  type CodingTrajectoryToolCall,
  type TrajectoryFailureClass,
} from "../services/harness/trajectory-store.js";
import type {
  EvalReport,
  EvalRunTrace,
  EvalTaskReport,
  FailureTaxonomy,
} from "./types.js";

const FAILURE_CLASSES = new Set<string>([
  "context_overflow",
  "edit_mismatch",
  "stuck_loop",
  "test_regression",
  "permission_denied",
  "timeout_or_hang",
  "incomplete_plan",
  "unknown",
]);

function asFailureClass(
  value: FailureTaxonomy | string | null | undefined,
): TrajectoryFailureClass | undefined {
  if (!value) return undefined;
  return FAILURE_CLASSES.has(value)
    ? (value as TrajectoryFailureClass)
    : "unknown";
}

function summarizeArgs(args: Record<string, unknown> | undefined): string {
  if (!args) return "";
  try {
    return JSON.stringify(args);
  } catch {
    return "[unserializable-args]";
  }
}

function mapToolCalls(
  trace: EvalRunTrace | undefined,
): CodingTrajectoryToolCall[] {
  if (!trace?.toolCalls?.length) return [];
  return trace.toolCalls.map((call, index) => ({
    turn: index + 1,
    name: call.name,
    argsSummary: summarizeArgs(call.args),
    ok: call.ok,
    durationMs: 0,
    outputPreview: call.error ?? (call.path ? `path=${call.path}` : ""),
  }));
}

function buildTokens(task: EvalTaskReport): CodingTrajectoryRecord["tokens"] {
  const input = task.telemetry?.inputTokens ?? 0;
  const output = task.telemetry?.outputTokens ?? 0;
  const cachedInput = task.telemetry?.promptCacheHitTokens ?? 0;
  const subagentTokens = task.telemetry?.subagentTokens ?? 0;
  const effectiveTokens = computeEffectiveTokens({
    inputTokens: input,
    outputTokens: output,
    ...(cachedInput > 0 ? { cacheReadInputTokens: cachedInput } : {}),
  });
  return {
    input,
    output,
    cachedInput,
    subagentTokens,
    effectiveTokens,
  };
}

function verifierSummaryOf(task: EvalTaskReport): string | undefined {
  const vm = task.telemetry?.verifierMetrics;
  if (!vm) return undefined;
  if (
    vm.checksRun <= 0 &&
    vm.failuresCaught <= 0 &&
    vm.repairsSucceeded <= 0 &&
    vm.tscSkippedCount <= 0
  ) {
    return undefined;
  }
  return (
    `checks=${vm.checksRun} failures=${vm.failuresCaught}` +
    ` repairsOk=${vm.repairsSucceeded} tscSkipped=${vm.tscSkippedCount}` +
    (vm.skippedReason ? ` skippedReason=${vm.skippedReason}` : "")
  );
}

function trajectoryIdFor(
  report: EvalReport,
  task: EvalTaskReport,
  index: number,
): string {
  const digest = createHash("sha1")
    .update(
      [
        report.runnerId,
        task.taskId,
        report.generatedAt,
        String(index),
        randomUUID(),
      ].join("|"),
    )
    .digest("hex")
    .slice(0, 12);
  return `${report.runnerId}-${task.taskId}-${digest}`;
}

export function evalTaskToCodingTrajectory(input: {
  report: EvalReport;
  task: EvalTaskReport;
  trace?: EvalRunTrace;
  suite: string;
  model?: string | null;
  index: number;
}): CodingTrajectoryRecord {
  const { report, task, trace, suite, model, index } = input;
  const failureClass = asFailureClass(
    task.trajectoryClassification?.primary ?? task.failureTaxonomy,
  );
  const errorSummary =
    !task.passed && task.reasons.length > 0
      ? task.reasons.join("; ").slice(0, 2_000)
      : undefined;

  const verifierSummary = verifierSummaryOf(task);
  return {
    trajectoryId: trajectoryIdFor(report, task, index),
    timestamp: report.generatedAt,
    taskId: task.taskId,
    suite,
    runner: report.runnerId,
    model: model?.trim() || "unknown",
    passed: task.passed,
    stopReason: task.stopReason ?? (task.passed ? "completed" : "unknown"),
    turns: task.turns,
    durationMs: task.durationMs,
    tokens: buildTokens(task),
    toolCalls: mapToolCalls(trace),
    changedPaths: [...task.changedPaths],
    ...(verifierSummary ? { verifierSummary } : {}),
    ...(failureClass && !task.passed ? { failureClass } : {}),
    ...(errorSummary ? { errorSummary } : {}),
  };
}

export function saveEvalReportTrajectories(input: {
  dir: string;
  report: EvalReport;
  traces?: readonly EvalRunTrace[];
  suite: string;
  model?: string | null;
}): {
  saved: number;
  dir: string;
  analysisPath: string | null;
  fixturesExported: number;
} {
  const store = new TrajectoryStore({ dir: input.dir });
  const byTaskId = new Map(
    (input.traces ?? []).map((trace) => [trace.taskId, trace] as const),
  );
  let saved = 0;
  for (let i = 0; i < input.report.tasks.length; i += 1) {
    const task = input.report.tasks[i]!;
    store.save(
      evalTaskToCodingTrajectory({
        report: input.report,
        task,
        trace: byTaskId.get(task.taskId),
        suite: input.suite,
        model: input.model,
        index: i,
      }),
    );
    saved += 1;
  }

  const records = store.loadAll();
  const analysis = store.analyzeFailures(records);
  const analysisPath = join(store.dir, "self-improvement-report.md");
  writeFileSync(analysisPath, analysis.markdownReport, "utf8");

  const fixturesDir = join(store.dir, "regression-fixtures");
  const exported = store.exportRegressionFixtures(records, fixturesDir);

  return {
    saved,
    dir: store.dir,
    analysisPath,
    fixturesExported: exported.length,
  };
}
