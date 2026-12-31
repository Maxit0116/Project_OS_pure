/**
 * Path C V15 consolidation — optional eval CLI bridge into TrajectoryStore.
 *
 * Maps graded eval tasks + run traces into sanitized CodingTrajectoryRecord
 * entries. Opt-in only (`--save-trajectories <dir>`); default CI paths stay
 * untouched.
 *
 * Path C V17: propagate real per-tool `durationMs`, resolved `model`, and
 * redacted `outputPreview` (V16 trajectories had durationMs:0 / model:unknown /
 * empty previews).
 */
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { computeEffectiveTokens } from "../services/agent-tool-loop/effective-token-budget.js";
import {
  redactTrajectorySecrets,
  TrajectoryStore,
  type CodingTrajectoryRecord,
  type CodingTrajectoryToolCall,
  type TrajectoryFailureClass,
} from "../services/harness/trajectory-store.js";
import type {
  EvalReport,
  EvalRunTrace,
  EvalTaskReport,
  EvalToolCallTrace,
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

/** Soft cap for trajectory outputPreview before TrajectoryStore clamps further. */
export const TRAJECTORY_OUTPUT_PREVIEW_MAX_CHARS = 800;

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

/**
 * Build a redacted, bounded output preview for TrajectoryStore.
 * Prefer explicit `outputPreview`, then error text, then path hint.
 */
export function buildToolOutputPreview(
  call: EvalToolCallTrace,
  maxChars: number = TRAJECTORY_OUTPUT_PREVIEW_MAX_CHARS,
): string {
  const raw =
    (typeof call.outputPreview === "string" && call.outputPreview.trim()
      ? call.outputPreview
      : null) ??
    (typeof call.error === "string" && call.error.trim()
      ? call.error
      : null) ??
    (call.path ? `path=${call.path}` : "");
  const redacted = redactTrajectorySecrets(raw);
  if (redacted.length <= maxChars) return redacted;
  return `${redacted.slice(0, maxChars)}…[truncated ${redacted.length - maxChars} chars]`;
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
    durationMs: Math.max(0, Number(call.durationMs) || 0),
    outputPreview: buildToolOutputPreview(call),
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
  const sv = task.telemetry?.specVerifier;
  const parts: string[] = [];
  if (
    vm &&
    (vm.checksRun > 0 ||
      vm.failuresCaught > 0 ||
      vm.repairsSucceeded > 0 ||
      vm.tscSkippedCount > 0)
  ) {
    parts.push(
      `checks=${vm.checksRun} failures=${vm.failuresCaught}` +
        ` repairsOk=${vm.repairsSucceeded} tscSkipped=${vm.tscSkippedCount}` +
        (vm.skippedReason ? ` skippedReason=${vm.skippedReason}` : ""),
    );
  }
  if (sv && (sv.checks > 0 || sv.catches > 0 || sv.repairs > 0)) {
    parts.push(
      `specVerifier checks=${sv.checks} catches=${sv.catches} repairs=${sv.repairs}`,
    );
  }
  if (task.telemetry?.deadEndBreakerTriggers) {
    parts.push(
      `deadEndBreakerTriggers=${task.telemetry.deadEndBreakerTriggers}`,
    );
  }
  if (task.telemetry?.deadEndRollbacks) {
    parts.push(`deadEndRollbacks=${task.telemetry.deadEndRollbacks}`);
  }
  if (task.telemetry?.rollbackBackend) {
    parts.push(`rollbackBackend=${task.telemetry.rollbackBackend}`);
  }
  if (task.telemetry?.behavioralNudges) {
    parts.push(`behavioralNudges=${task.telemetry.behavioralNudges}`);
  }
  if (task.telemetry?.compactedToolOutputs) {
    parts.push(
      `compactedToolOutputs=${task.telemetry.compactedToolOutputs}`,
    );
  }
  if (task.telemetry?.compactedCharsSaved) {
    parts.push(
      `compactedCharsSaved=${task.telemetry.compactedCharsSaved}`,
    );
  }
  if (task.telemetry?.rollbackDiagnosisUsed) {
    parts.push("rollbackDiagnosisUsed=true");
  }
  if (task.telemetry?.crossFileDiagnosticsSurfaced) {
    parts.push(
      `crossFileDiagnosticsSurfaced=${task.telemetry.crossFileDiagnosticsSurfaced}`,
    );
  }
  if (task.telemetry?.importCycleDiagnosticsSurfaced) {
    parts.push(
      `importCycleDiagnosticsSurfaced=${task.telemetry.importCycleDiagnosticsSurfaced}`,
    );
  }
  if (parts.length === 0) return undefined;
  return parts.join(" | ");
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

/** Prefer trace.model, then explicit CLI model, never empty → "unknown". */
export function resolveTrajectoryModel(input: {
  trace?: EvalRunTrace;
  model?: string | null;
}): string {
  const fromTrace = input.trace?.model?.trim();
  if (fromTrace) return fromTrace;
  const fromArg = input.model?.trim();
  if (fromArg) return fromArg;
  return "unknown";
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
    model: resolveTrajectoryModel({
      ...(trace ? { trace } : {}),
      model: model ?? null,
    }),
    passed: task.passed,
    stopReason: task.stopReason ?? (task.passed ? "completed" : "unknown"),
    turns: task.turns,
    durationMs: task.durationMs,
    tokens: buildTokens(task),
    toolCalls: mapToolCalls(trace),
    changedPaths: [...task.changedPaths],
    ...(verifierSummary ? { verifierSummary } : {}),
    ...(task.telemetry?.deadEndBreakerTriggers !== undefined
      ? { deadEndBreakerTriggers: task.telemetry.deadEndBreakerTriggers }
      : {}),
    ...(task.telemetry?.deadEndRollbacks !== undefined
      ? { deadEndRollbacks: task.telemetry.deadEndRollbacks }
      : {}),
    ...(task.telemetry?.rollbackBackend !== undefined
      ? { rollbackBackend: task.telemetry.rollbackBackend }
      : {}),
    ...(task.telemetry?.behavioralNudges !== undefined
      ? { behavioralNudges: task.telemetry.behavioralNudges }
      : {}),
    ...(task.telemetry?.compactedToolOutputs !== undefined
      ? { compactedToolOutputs: task.telemetry.compactedToolOutputs }
      : {}),
    ...(task.telemetry?.compactedCharsSaved !== undefined
      ? { compactedCharsSaved: task.telemetry.compactedCharsSaved }
      : {}),
    ...(task.telemetry?.rollbackDiagnosisUsed === true
      ? { rollbackDiagnosisUsed: true }
      : {}),
    ...(task.telemetry?.crossFileDiagnosticsSurfaced !== undefined
      ? {
          crossFileDiagnosticsSurfaced:
            task.telemetry.crossFileDiagnosticsSurfaced,
        }
      : {}),
    ...(task.telemetry?.importCycleDiagnosticsSurfaced !== undefined
      ? {
          importCycleDiagnosticsSurfaced:
            task.telemetry.importCycleDiagnosticsSurfaced,
        }
      : {}),
    ...(task.telemetry?.specVerifier
      ? { specVerifier: { ...task.telemetry.specVerifier } }
      : {}),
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
    const trace = byTaskId.get(task.taskId);
    store.save(
      evalTaskToCodingTrajectory({
        report: input.report,
        task,
        ...(trace ? { trace } : {}),
        suite: input.suite,
        model: input.model ?? null,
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
