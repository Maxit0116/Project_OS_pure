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

/** Build EvalRunTelemetry from an AgentToolLoop result + collected events. */
export function telemetryFromToolLoopResult(
  result: AgentToolLoopResult,
  events?: readonly AgentToolLoopEvent[],
): EvalRunTelemetry {
  const inputTokens = result.usage.inputTokens;
  const promptCacheHitTokens = result.usage.cacheReadInputTokens ?? 0;
  const verifierMetrics = verifierMetricsFromEvents(
    events ?? result.events ?? [],
  );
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
  const hasExplore =
    exploreCalls > 0 ||
    subagentTokens > 0 ||
    result.subagentUsage !== undefined;
  const hasZeroDiff =
    result.zeroDiffNudgesTriggered !== undefined ||
    (events ?? result.events ?? []).some(
      (e) => e.kind === "zero_diff_finish_gate",
    );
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
  };
}
