/**
 * Eval telemetry helpers — prompt-cache hit aggregation + DiffVerifier counters.
 */
import type { AgentToolLoopEvent, AgentToolLoopResult } from "../services/agent-tool-loop/index.js";
import type { EvalRunTelemetry, EvalVerifierMetrics } from "./types.js";

export function emptyVerifierMetrics(): EvalVerifierMetrics {
  return {
    checksRun: 0,
    failuresCaught: 0,
    repairsSucceeded: 0,
    tscSkippedCount: 0,
    triggered: 0,
    repaired: 0,
    tscSkipped: 0,
  };
}

export function mergeVerifierMetrics(
  a: EvalVerifierMetrics,
  b: EvalVerifierMetrics,
): EvalVerifierMetrics {
  const checksRun = a.checksRun + b.checksRun;
  const failuresCaught = a.failuresCaught + b.failuresCaught;
  const repairsSucceeded = a.repairsSucceeded + b.repairsSucceeded;
  const tscSkippedCount = a.tscSkippedCount + b.tscSkippedCount;
  const repaired = a.repaired + b.repaired;
  const skippedReason = b.skippedReason ?? a.skippedReason;
  return {
    checksRun,
    failuresCaught,
    repairsSucceeded,
    tscSkippedCount,
    triggered: checksRun,
    repaired,
    tscSkipped: tscSkippedCount,
    ...(skippedReason ? { skippedReason } : {}),
  };
}

/**
 * Aggregate DiffVerifier trajectory events into eval report counters.
 *
 * - checksRun: `deterministic` / `clean_context` phases
 * - failuresCaught: checks where `passed === false` or report.passed === false
 * - repairsSucceeded: `approved` events after at least one `repair_injected`
 * - repaired: count of `repair_injected` events
 * - tscSkippedCount: reports with `typecheckSkipped`
 */
export function verifierMetricsFromEvents(
  events: readonly AgentToolLoopEvent[],
): EvalVerifierMetrics {
  const metrics = emptyVerifierMetrics();
  let sawRepairInjected = false;
  for (const event of events) {
    if (event.kind !== "post_edit_verifier") continue;
    if (event.phase === "deterministic" || event.phase === "clean_context") {
      metrics.checksRun += 1;
      const failed =
        event.passed === false ||
        event.report?.passed === false ||
        event.verdict === "needs_repair";
      if (failed) metrics.failuresCaught += 1;
      if (event.report?.typecheckSkipped) {
        metrics.tscSkippedCount += 1;
        const note = event.report.notes?.find((n) => /typecheck|tsc/i.test(n));
        if (note) metrics.skippedReason = note;
        else if (!metrics.skippedReason) {
          metrics.skippedReason = "typecheck skipped";
        }
      }
    } else if (event.phase === "repair_injected") {
      metrics.repaired += 1;
      sawRepairInjected = true;
    } else if (event.phase === "approved" && sawRepairInjected) {
      metrics.repairsSucceeded += 1;
      sawRepairInjected = false;
    }
  }
  metrics.triggered = metrics.checksRun;
  metrics.tscSkipped = metrics.tscSkippedCount;
  return metrics;
}

export function cacheHitRate(inputTokens: number, cacheHits: number): number {
  if (!Number.isFinite(inputTokens) || inputTokens <= 0) return 0;
  if (!Number.isFinite(cacheHits) || cacheHits <= 0) return 0;
  return Math.min(1, cacheHits / inputTokens);
}

/**
 * V29: Aggregate cross-file / import-cycle diagnostic surfacing counts from
 * edit_file / write_file tool_result payloads (post compact/debounce).
 */
export function diagnosticSurfaceCountsFromEvents(
  events: readonly AgentToolLoopEvent[],
): {
  crossFileDiagnosticsSurfaced: number;
  importCycleDiagnosticsSurfaced: number;
} {
  let crossFileDiagnosticsSurfaced = 0;
  let importCycleDiagnosticsSurfaced = 0;
  for (const event of events) {
    if (event.kind !== "tool_result" || !event.data) continue;
    const cross = event.data.crossFileDiagnosticsSurfaced;
    const cycles = event.data.importCycleDiagnosticsSurfaced;
    if (typeof cross === "number" && Number.isFinite(cross) && cross > 0) {
      crossFileDiagnosticsSurfaced += Math.floor(cross);
    }
    if (typeof cycles === "number" && Number.isFinite(cycles) && cycles > 0) {
      importCycleDiagnosticsSurfaced += Math.floor(cycles);
    }
  }
  return { crossFileDiagnosticsSurfaced, importCycleDiagnosticsSurfaced };
}

/** Build EvalRunTelemetry from an AgentToolLoop result + collected events. */
export function telemetryFromToolLoopResult(
  result: AgentToolLoopResult,
  events?: readonly AgentToolLoopEvent[],
): EvalRunTelemetry {
  const allEvents = events ?? result.events ?? [];
  const inputTokens = result.usage.inputTokens;
  const promptCacheHitTokens = result.usage.cacheReadInputTokens ?? 0;
  const verifierMetrics = verifierMetricsFromEvents(allEvents);
  const hasVerifier =
    verifierMetrics.checksRun > 0 ||
    verifierMetrics.repaired > 0 ||
    verifierMetrics.tscSkippedCount > 0;
  const exploreCalls = result.subagentUsage?.exploreCalls ?? 0;
  const subagentTokens = result.subagentUsage
    ? (result.subagentUsage.inputTokens ?? 0) +
      (result.subagentUsage.outputTokens ?? 0)
    : 0;
  const zeroDiffNudgesTriggered = result.zeroDiffNudgesTriggered ?? 0;
  const deadEndBreakerTriggers = result.deadEndBreakerTriggers ?? 0;
  const deadEndRollbacks = result.deadEndRollbacks ?? 0;
  const rollbackBackend = result.rollbackBackend;
  const behavioralNudges = result.behavioralNudges ?? 0;
  const compactedToolOutputs = result.compactedToolOutputs ?? 0;
  const compactedCharsSaved = result.compactedCharsSaved ?? 0;
  const rollbackDiagnosisUsed = result.rollbackDiagnosisUsed === true;
  const diagnosticSurfaces = diagnosticSurfaceCountsFromEvents(allEvents);
  const crossFileDiagnosticsSurfaced =
    diagnosticSurfaces.crossFileDiagnosticsSurfaced;
  const importCycleDiagnosticsSurfaced =
    diagnosticSurfaces.importCycleDiagnosticsSurfaced;
  const specVerifier = result.specVerifier;
  const hasExplore =
    exploreCalls > 0 ||
    subagentTokens > 0 ||
    result.subagentUsage !== undefined;
  const hasZeroDiff =
    result.zeroDiffNudgesTriggered !== undefined ||
    allEvents.some((e) => e.kind === "zero_diff_finish_gate");
  const hasV21Breaker =
    result.deadEndBreakerTriggers !== undefined || deadEndBreakerTriggers > 0;
  const hasV24Rollback =
    result.deadEndRollbacks !== undefined ||
    deadEndRollbacks > 0 ||
    rollbackBackend !== undefined;
  const hasBehavioralNudges =
    result.behavioralNudges !== undefined || behavioralNudges > 0;
  const hasCompaction =
    result.compactedToolOutputs !== undefined ||
    result.compactedCharsSaved !== undefined ||
    compactedToolOutputs > 0 ||
    compactedCharsSaved > 0;
  const hasSpecVerifier =
    specVerifier !== undefined &&
    (specVerifier.checks > 0 ||
      specVerifier.catches > 0 ||
      specVerifier.repairs > 0 ||
      result.specVerifier !== undefined);
  const hasV29Diagnostics =
    rollbackDiagnosisUsed ||
    crossFileDiagnosticsSurfaced > 0 ||
    importCycleDiagnosticsSurfaced > 0 ||
    result.rollbackDiagnosisUsed !== undefined;
  return {
    inputTokens,
    outputTokens: result.usage.outputTokens,
    toolCalls: result.usage.toolCalls,
    ...(promptCacheHitTokens > 0 || result.usage.cacheReadInputTokens !== undefined
      ? {
          promptCacheHitTokens,
          cacheHitRate: cacheHitRate(inputTokens, promptCacheHitTokens),
        }
      : {}),
    ...(hasVerifier ? { verifierMetrics } : {}),
    ...(hasExplore
      ? {
          exploreCalls,
          subagentTokens,
        }
      : {}),
    ...(hasZeroDiff ? { zeroDiffNudgesTriggered } : {}),
    ...(hasV21Breaker ? { deadEndBreakerTriggers } : {}),
    ...(hasV24Rollback
      ? {
          deadEndRollbacks,
          ...(rollbackBackend !== undefined ? { rollbackBackend } : {}),
        }
      : {}),
    ...(hasBehavioralNudges ? { behavioralNudges } : {}),
    ...(hasCompaction
      ? { compactedToolOutputs, compactedCharsSaved }
      : {}),
    ...(hasV29Diagnostics
      ? {
          ...(rollbackDiagnosisUsed || result.rollbackDiagnosisUsed !== undefined
            ? { rollbackDiagnosisUsed }
            : {}),
          ...(crossFileDiagnosticsSurfaced > 0
            ? { crossFileDiagnosticsSurfaced }
            : {}),
          ...(importCycleDiagnosticsSurfaced > 0
            ? { importCycleDiagnosticsSurfaced }
            : {}),
        }
      : {}),
    ...(hasSpecVerifier && specVerifier ? { specVerifier } : {}),
  };
}

export function mergeRunTelemetry(
  a: EvalRunTelemetry,
  b: EvalRunTelemetry,
): EvalRunTelemetry {
  const inputTokens = (a.inputTokens ?? 0) + (b.inputTokens ?? 0);
  const outputTokens = (a.outputTokens ?? 0) + (b.outputTokens ?? 0);
  const toolCalls = (a.toolCalls ?? 0) + (b.toolCalls ?? 0);
  const totalCostUsd = (a.totalCostUsd ?? 0) + (b.totalCostUsd ?? 0);
  const promptCacheHitTokens =
    (a.promptCacheHitTokens ?? 0) + (b.promptCacheHitTokens ?? 0);
  const exploreCalls = (a.exploreCalls ?? 0) + (b.exploreCalls ?? 0);
  const subagentTokens = (a.subagentTokens ?? 0) + (b.subagentTokens ?? 0);
  const zeroDiffNudgesTriggered =
    (a.zeroDiffNudgesTriggered ?? 0) + (b.zeroDiffNudgesTriggered ?? 0);
  const deadEndBreakerTriggers =
    (a.deadEndBreakerTriggers ?? 0) + (b.deadEndBreakerTriggers ?? 0);
  const deadEndRollbacks =
    (a.deadEndRollbacks ?? 0) + (b.deadEndRollbacks ?? 0);
  const rollbackBackend = b.rollbackBackend ?? a.rollbackBackend;
  const behavioralNudges =
    (a.behavioralNudges ?? 0) + (b.behavioralNudges ?? 0);
  const compactedToolOutputs =
    (a.compactedToolOutputs ?? 0) + (b.compactedToolOutputs ?? 0);
  const compactedCharsSaved =
    (a.compactedCharsSaved ?? 0) + (b.compactedCharsSaved ?? 0);
  const rollbackDiagnosisUsed =
    a.rollbackDiagnosisUsed === true || b.rollbackDiagnosisUsed === true;
  const crossFileDiagnosticsSurfaced =
    (a.crossFileDiagnosticsSurfaced ?? 0) +
    (b.crossFileDiagnosticsSurfaced ?? 0);
  const importCycleDiagnosticsSurfaced =
    (a.importCycleDiagnosticsSurfaced ?? 0) +
    (b.importCycleDiagnosticsSurfaced ?? 0);
  const specVerifier =
    a.specVerifier || b.specVerifier
      ? {
          checks:
            (a.specVerifier?.checks ?? 0) + (b.specVerifier?.checks ?? 0),
          catches:
            (a.specVerifier?.catches ?? 0) + (b.specVerifier?.catches ?? 0),
          repairs:
            (a.specVerifier?.repairs ?? 0) + (b.specVerifier?.repairs ?? 0),
        }
      : undefined;
  const tierUsage =
    a.tierUsage || b.tierUsage
      ? {
          fast: {
            calls:
              (a.tierUsage?.fast.calls ?? 0) + (b.tierUsage?.fast.calls ?? 0),
            inputTokens:
              (a.tierUsage?.fast.inputTokens ?? 0) +
              (b.tierUsage?.fast.inputTokens ?? 0),
            outputTokens:
              (a.tierUsage?.fast.outputTokens ?? 0) +
              (b.tierUsage?.fast.outputTokens ?? 0),
            latencyMs:
              (a.tierUsage?.fast.latencyMs ?? 0) +
              (b.tierUsage?.fast.latencyMs ?? 0),
          },
          flagship: {
            calls:
              (a.tierUsage?.flagship.calls ?? 0) +
              (b.tierUsage?.flagship.calls ?? 0),
            inputTokens:
              (a.tierUsage?.flagship.inputTokens ?? 0) +
              (b.tierUsage?.flagship.inputTokens ?? 0),
            outputTokens:
              (a.tierUsage?.flagship.outputTokens ?? 0) +
              (b.tierUsage?.flagship.outputTokens ?? 0),
            latencyMs:
              (a.tierUsage?.flagship.latencyMs ?? 0) +
              (b.tierUsage?.flagship.latencyMs ?? 0),
          },
        }
      : undefined;
  const verifierMetrics =
    a.verifierMetrics || b.verifierMetrics
      ? mergeVerifierMetrics(
          a.verifierMetrics ?? emptyVerifierMetrics(),
          b.verifierMetrics ?? emptyVerifierMetrics(),
        )
      : undefined;
  return {
    inputTokens,
    outputTokens,
    toolCalls,
    ...(totalCostUsd > 0 ? { totalCostUsd } : {}),
    ...(promptCacheHitTokens > 0 ||
    a.promptCacheHitTokens !== undefined ||
    b.promptCacheHitTokens !== undefined
      ? {
          promptCacheHitTokens,
          cacheHitRate: cacheHitRate(inputTokens, promptCacheHitTokens),
        }
      : {}),
    ...(verifierMetrics ? { verifierMetrics } : {}),
    ...(a.exploreCalls !== undefined ||
    b.exploreCalls !== undefined ||
    a.subagentTokens !== undefined ||
    b.subagentTokens !== undefined
      ? { exploreCalls, subagentTokens }
      : {}),
    ...(a.zeroDiffNudgesTriggered !== undefined ||
    b.zeroDiffNudgesTriggered !== undefined
      ? { zeroDiffNudgesTriggered }
      : {}),
    ...(a.deadEndBreakerTriggers !== undefined ||
    b.deadEndBreakerTriggers !== undefined
      ? { deadEndBreakerTriggers }
      : {}),
    ...(a.deadEndRollbacks !== undefined ||
    b.deadEndRollbacks !== undefined ||
    a.rollbackBackend !== undefined ||
    b.rollbackBackend !== undefined
      ? {
          deadEndRollbacks,
          ...(rollbackBackend !== undefined ? { rollbackBackend } : {}),
        }
      : {}),
    ...(a.behavioralNudges !== undefined || b.behavioralNudges !== undefined
      ? { behavioralNudges }
      : {}),
    ...(a.compactedToolOutputs !== undefined ||
    b.compactedToolOutputs !== undefined ||
    a.compactedCharsSaved !== undefined ||
    b.compactedCharsSaved !== undefined
      ? { compactedToolOutputs, compactedCharsSaved }
      : {}),
    ...(a.rollbackDiagnosisUsed !== undefined ||
    b.rollbackDiagnosisUsed !== undefined
      ? { rollbackDiagnosisUsed }
      : {}),
    ...(a.crossFileDiagnosticsSurfaced !== undefined ||
    b.crossFileDiagnosticsSurfaced !== undefined
      ? { crossFileDiagnosticsSurfaced }
      : {}),
    ...(a.importCycleDiagnosticsSurfaced !== undefined ||
    b.importCycleDiagnosticsSurfaced !== undefined
      ? { importCycleDiagnosticsSurfaced }
      : {}),
    ...(specVerifier ? { specVerifier } : {}),
    ...(tierUsage ? { tierUsage } : {}),
  };
}
