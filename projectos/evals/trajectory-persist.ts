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
import {
  normalizeX2AdoptionTelemetry,
  normalizeX3AdoptionTelemetry,
  type EvalX2AdoptionTelemetry,
  type EvalX3AdoptionTelemetry,
} from "./x2-adoption-telemetry.js";

/**
 * Eval-side trajectory record: CodingTrajectoryRecord plus optional X2/X3
 * adoption fields. TrajectoryStore.sanitizeRecord strips unknown keys, so
 * {@link saveEvalReportTrajectories} re-writes JSONL/run JSON after save.
 */
export type EvalCodingTrajectoryRecord = CodingTrajectoryRecord & {
  x2Adoption?: EvalX2AdoptionTelemetry;
  x3Adoption?: EvalX3AdoptionTelemetry;
  /** X5-B escalation counters (stripped by TrajectoryStore; rehydrated). */
  escalationsAttempted?: number;
  escalationsRecovered?: number;
  escalationTokens?: number;
  /** X6-B live-loop counters (stripped by TrajectoryStore; rehydrated). */
  adaptiveComped?: number;
  adaptiveCharsSaved?: number;
  oscillationBlocks?: number;
  runtimeVerifyTriggers?: number;
  symbolGraphPivots?: number;
  protectedFileReverts?: number;
  /**
   * V30 / scorecard-parity counters (TrajectoryStore strips unknown keys;
   * rehydrated so failure-miner matches A/B scorecards).
   */
  testHangKills?: number;
  bashMutationEdits?: number;
  bestCheckpointRestores?: number;
  zeroEditGuardTriggers?: number;
  preFinishGateTriggers?: number;
  /**
   * X7-B: clean-context critic triggers (0 / omitted before X7-A merges).
   */
  cleanContextCriticTriggers?: number;
};

const FAILURE_CLASSES = new Set<string>([
  "provider_quota_error",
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
  // X10-D: persist provider_quota_error as a string even though the harness
  // TrajectoryFailureClass union predates it (JSONL is untyped at rest).
  return FAILURE_CLASSES.has(value)
    ? (value as TrajectoryFailureClass)
    : "unknown";
}

const TOOL_ARGS_SUMMARY_MAX_CHARS = 240;

function truncateSafe(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1))}…`;
}

/**
 * Compact tool-args summary for trajectories: prefer path / command targets,
 * truncate safely so multi-lang + TS suites stay readable and secret-light.
 */
export function summarizeToolCallArgs(
  call: Pick<EvalToolCallTrace, "args" | "path" | "name">,
): string {
  const pathHint =
    typeof call.path === "string" && call.path.trim()
      ? truncateSafe(call.path.trim(), 160)
      : undefined;
  const args = call.args;
  if (!args || typeof args !== "object") {
    return pathHint ? JSON.stringify({ path: pathHint }) : "";
  }
  const command =
    typeof args.command === "string"
      ? truncateSafe(args.command, 160)
      : typeof args.cmd === "string"
        ? truncateSafe(args.cmd, 160)
        : undefined;
  const filePath =
    pathHint ??
    (typeof args.path === "string"
      ? truncateSafe(args.path, 160)
      : typeof args.file_path === "string"
        ? truncateSafe(args.file_path, 160)
        : typeof args.filePath === "string"
          ? truncateSafe(args.filePath, 160)
          : undefined);
  const compact: Record<string, unknown> = {};
  if (filePath) compact.path = filePath;
  if (command) compact.command = command;
  if (Object.keys(compact).length === 0) {
    try {
      return truncateSafe(JSON.stringify(args), TOOL_ARGS_SUMMARY_MAX_CHARS);
    } catch {
      return "[unserializable-args]";
    }
  }
  try {
    return truncateSafe(JSON.stringify(compact), TOOL_ARGS_SUMMARY_MAX_CHARS);
  } catch {
    return pathHint ? JSON.stringify({ path: pathHint }) : "";
  }
}

function summarizeArgs(args: Record<string, unknown> | undefined): string {
  return summarizeToolCallArgs({
    name: "tool",
    ...(args ? { args } : {}),
  });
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
    argsSummary: summarizeToolCallArgs(call),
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
  const x2 = task.telemetry?.x2Adoption;
  if (x2) {
    parts.push(
      `x2Adoption surgicalExact=${x2.surgicalExactEdits}` +
        ` surgicalFuzzy=${x2.surgicalFuzzyEdits}` +
        ` surgicalAnchor=${x2.surgicalAnchorEdits}` +
        ` syntaxRej=${x2.syntaxCheckRejections}` +
        ` compress=${x2.outputCompressions}` +
        ` cacheStable=${x2.cachePrefixStable ? 1 : 0}` +
        ` bootstrap=${x2.repoBootstrapInjected ? 1 : 0}` +
        ` bootstrapTok=${x2.repoBootstrapTokens}`,
    );
  }
  if (
    task.telemetry?.escalated === true ||
    (task.telemetry?.escalationsAttempted ?? 0) > 0 ||
    (task.telemetry?.escalationTokens ?? 0) > 0
  ) {
    parts.push(
      `escalation attempted=${task.telemetry?.escalationsAttempted ?? 0}` +
        ` recovered=${task.telemetry?.escalationsRecovered ?? 0}` +
        ` tokens=${task.telemetry?.escalationTokens ?? 0}` +
        ` escalated=${task.telemetry?.escalated === true ? 1 : 0}` +
        ` recoveredFlag=${task.telemetry?.escalationRecovered === true ? 1 : 0}`,
    );
  }
  if (
    (task.telemetry?.adaptiveComped ?? 0) > 0 ||
    (task.telemetry?.adaptiveCharsSaved ?? 0) > 0 ||
    (task.telemetry?.oscillationBlocks ?? 0) > 0 ||
    (task.telemetry?.runtimeVerifyTriggers ?? 0) > 0 ||
    (task.telemetry?.symbolGraphPivots ?? 0) > 0 ||
    (task.telemetry?.protectedFileReverts ?? 0) > 0 ||
    task.telemetry?.adaptiveComped !== undefined ||
    task.telemetry?.oscillationBlocks !== undefined ||
    task.telemetry?.runtimeVerifyTriggers !== undefined ||
    task.telemetry?.symbolGraphPivots !== undefined ||
    task.telemetry?.protectedFileReverts !== undefined
  ) {
    parts.push(
      `x6Live adaptiveComped=${task.telemetry?.adaptiveComped ?? 0}` +
        ` adaptiveCharsSaved=${task.telemetry?.adaptiveCharsSaved ?? 0}` +
        ` oscillationBlocks=${task.telemetry?.oscillationBlocks ?? 0}` +
        ` runtimeVerifyTriggers=${task.telemetry?.runtimeVerifyTriggers ?? 0}` +
        ` symbolGraphPivots=${task.telemetry?.symbolGraphPivots ?? 0}` +
        ` protectedFileReverts=${task.telemetry?.protectedFileReverts ?? 0}`,
    );
  }
  if (
    task.telemetry?.bashMutationEdits !== undefined ||
    task.telemetry?.testHangKills !== undefined ||
    task.telemetry?.cleanContextCriticTriggers !== undefined
  ) {
    parts.push(
      `v30 bashMutationEdits=${task.telemetry?.bashMutationEdits ?? 0}` +
        ` testHangKills=${task.telemetry?.testHangKills ?? 0}` +
        ` cleanContextCriticTriggers=${task.telemetry?.cleanContextCriticTriggers ?? 0}`,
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
}): EvalCodingTrajectoryRecord {
  const { report, task, trace, suite, model, index } = input;
  const failureClass = asFailureClass(
    task.trajectoryClassification?.primary ?? task.failureTaxonomy,
  );
  const errorSummary =
    !task.passed && task.reasons.length > 0
      ? task.reasons.join("; ").slice(0, 2_000)
      : undefined;

  const verifierSummary = verifierSummaryOf(task);
  const x2Adoption = normalizeX2AdoptionTelemetry(task.telemetry?.x2Adoption);
  const x3Adoption = normalizeX3AdoptionTelemetry(task.telemetry?.x3Adoption);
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
    ...(x2Adoption ? { x2Adoption } : {}),
    ...(x3Adoption ? { x3Adoption } : {}),
    ...(task.telemetry?.escalationsAttempted !== undefined
      ? { escalationsAttempted: task.telemetry.escalationsAttempted }
      : {}),
    ...(task.telemetry?.escalationsRecovered !== undefined
      ? { escalationsRecovered: task.telemetry.escalationsRecovered }
      : {}),
    ...(task.telemetry?.escalationTokens !== undefined
      ? { escalationTokens: task.telemetry.escalationTokens }
      : {}),
    ...(task.telemetry?.adaptiveComped !== undefined
      ? { adaptiveComped: task.telemetry.adaptiveComped }
      : {}),
    ...(task.telemetry?.adaptiveCharsSaved !== undefined
      ? { adaptiveCharsSaved: task.telemetry.adaptiveCharsSaved }
      : {}),
    ...(task.telemetry?.oscillationBlocks !== undefined
      ? { oscillationBlocks: task.telemetry.oscillationBlocks }
      : {}),
    ...(task.telemetry?.runtimeVerifyTriggers !== undefined
      ? { runtimeVerifyTriggers: task.telemetry.runtimeVerifyTriggers }
      : {}),
    ...(task.telemetry?.symbolGraphPivots !== undefined
      ? { symbolGraphPivots: task.telemetry.symbolGraphPivots }
      : {}),
    ...(task.telemetry?.protectedFileReverts !== undefined
      ? { protectedFileReverts: task.telemetry.protectedFileReverts }
      : {}),
    ...(task.telemetry?.testHangKills !== undefined
      ? { testHangKills: task.telemetry.testHangKills }
      : {}),
    ...(task.telemetry?.bashMutationEdits !== undefined
      ? { bashMutationEdits: task.telemetry.bashMutationEdits }
      : {}),
    ...(task.telemetry?.bestCheckpointRestores !== undefined
      ? { bestCheckpointRestores: task.telemetry.bestCheckpointRestores }
      : {}),
    ...(task.telemetry?.zeroEditGuardTriggers !== undefined
      ? { zeroEditGuardTriggers: task.telemetry.zeroEditGuardTriggers }
      : {}),
    ...(task.telemetry?.preFinishGateTriggers !== undefined
      ? { preFinishGateTriggers: task.telemetry.preFinishGateTriggers }
      : {}),
    ...(task.telemetry?.cleanContextCriticTriggers !== undefined
      ? {
          cleanContextCriticTriggers:
            task.telemetry.cleanContextCriticTriggers ?? 0,
        }
      : {}),
    ...(failureClass && !task.passed ? { failureClass } : {}),
    ...(errorSummary ? { errorSummary } : {}),
  };
}

/**
 * Re-attach adoption fields after TrajectoryStore sanitization (which only
 * keeps the typed CodingTrajectoryRecord keys).
 */
function rehydrateAdoptionFields(
  sanitized: CodingTrajectoryRecord,
  original: EvalCodingTrajectoryRecord,
): EvalCodingTrajectoryRecord {
  return {
    ...sanitized,
    ...(original.x2Adoption ? { x2Adoption: original.x2Adoption } : {}),
    ...(original.x3Adoption ? { x3Adoption: original.x3Adoption } : {}),
    ...(original.escalationsAttempted !== undefined
      ? { escalationsAttempted: original.escalationsAttempted }
      : {}),
    ...(original.escalationsRecovered !== undefined
      ? { escalationsRecovered: original.escalationsRecovered }
      : {}),
    ...(original.escalationTokens !== undefined
      ? { escalationTokens: original.escalationTokens }
      : {}),
    ...(original.adaptiveComped !== undefined
      ? { adaptiveComped: original.adaptiveComped }
      : {}),
    ...(original.adaptiveCharsSaved !== undefined
      ? { adaptiveCharsSaved: original.adaptiveCharsSaved }
      : {}),
    ...(original.oscillationBlocks !== undefined
      ? { oscillationBlocks: original.oscillationBlocks }
      : {}),
    ...(original.runtimeVerifyTriggers !== undefined
      ? { runtimeVerifyTriggers: original.runtimeVerifyTriggers }
      : {}),
    ...(original.symbolGraphPivots !== undefined
      ? { symbolGraphPivots: original.symbolGraphPivots }
      : {}),
    ...(original.protectedFileReverts !== undefined
      ? { protectedFileReverts: original.protectedFileReverts }
      : {}),
    ...(original.testHangKills !== undefined
      ? { testHangKills: original.testHangKills }
      : {}),
    ...(original.bashMutationEdits !== undefined
      ? { bashMutationEdits: original.bashMutationEdits }
      : {}),
    ...(original.bestCheckpointRestores !== undefined
      ? { bestCheckpointRestores: original.bestCheckpointRestores }
      : {}),
    ...(original.zeroEditGuardTriggers !== undefined
      ? { zeroEditGuardTriggers: original.zeroEditGuardTriggers }
      : {}),
    ...(original.preFinishGateTriggers !== undefined
      ? { preFinishGateTriggers: original.preFinishGateTriggers }
      : {}),
    ...(original.cleanContextCriticTriggers !== undefined
      ? {
          cleanContextCriticTriggers:
            original.cleanContextCriticTriggers ?? 0,
        }
      : {}),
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
  const enriched: EvalCodingTrajectoryRecord[] = [];
  for (let i = 0; i < input.report.tasks.length; i += 1) {
    const task = input.report.tasks[i]!;
    const trace = byTaskId.get(task.taskId);
    const original = evalTaskToCodingTrajectory({
      report: input.report,
      task,
      ...(trace ? { trace } : {}),
      suite: input.suite,
      model: input.model ?? null,
      index: i,
    });
    // TrajectoryStore strips unknown keys (x2Adoption/x3Adoption); rehydrate.
    const sanitized = store.save(original);
    const withAdoption = rehydrateAdoptionFields(sanitized, original);
    enriched.push(withAdoption);
    writeFileSync(
      store.runJsonPath(withAdoption.trajectoryId),
      `${JSON.stringify(withAdoption)}\n`,
      "utf8",
    );
  }

  // Rewrite JSONL so failure-miner / offline consumers see structured adoption.
  writeFileSync(
    store.jsonlPath(),
    `${enriched.map((row) => JSON.stringify(row)).join("\n")}\n`,
    "utf8",
  );

  const records = store.loadAll();
  const analysis = store.analyzeFailures(records);
  const analysisPath = join(store.dir, "self-improvement-report.md");
  writeFileSync(analysisPath, analysis.markdownReport, "utf8");

  const fixturesDir = join(store.dir, "regression-fixtures");
  const exported = store.exportRegressionFixtures(records, fixturesDir);

  return {
    saved: enriched.length,
    dir: store.dir,
    analysisPath,
    fixturesExported: exported.length,
  };
}
