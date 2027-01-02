/**
 * Eval telemetry helpers — prompt-cache hit aggregation + DiffVerifier counters.
 * V30: ceiling-push counters extracted from structured loop stats and/or
 * tool-output markers so Track C works before Track A/B merge.
 */
import type { AgentToolLoopEvent, AgentToolLoopResult } from "../services/agent-tool-loop/index.js";
import type { EvalRunTelemetry, EvalVerifierMetrics } from "./types.js";
import {
  mergeX2AdoptionTelemetry,
  mergeX3AdoptionTelemetry,
  normalizeX3AdoptionTelemetry,
  x2AdoptionFromLoopMetrics,
} from "./x2-adoption-telemetry.js";
import {
  hasX6LiveTelemetry,
  mergeX6LiveTelemetry,
  x6LiveTelemetryFromEvents,
  x6LiveTelemetryFromLoopStats,
  type X6LiveTelemetry,
} from "./x6-live-telemetry.js";

export type { X6LiveTelemetry };

/** V30 ceiling telemetry counters (always non-negative integers). */
export type V30CeilingTelemetry = {
  bestCheckpointRestores: number;
  zeroEditGuardTriggers: number;
  preFinishGateTriggers: number;
  testHangKills: number;
  bashMutationEdits: number;
};

/** Tool-output marker prefixes emitted by Track A / Track B once merged. */
export const V30_TOOL_OUTPUT_MARKERS = {
  testHang: "[TEST_HANG_DETECTED",
  bashMutation: "[NOTE: Source files mutated via bash",
  /** Repeated-failure signature → zero-edit / stall guard. */
  repeatedFailure: "[REPEATED_FAILURE_SIGNATURE",
  /** Optional structured marker aliases (forward-compatible). */
  bestCheckpoint: "[BEST_CHECKPOINT_RESTORE",
  zeroEditGuard: "[ZERO_EDIT_GUARD",
  preFinishGate: "[PRE_FINISH_GATE",
} as const;

export function emptyV30CeilingTelemetry(): V30CeilingTelemetry {
  return {
    bestCheckpointRestores: 0,
    zeroEditGuardTriggers: 0,
    preFinishGateTriggers: 0,
    testHangKills: 0,
    bashMutationEdits: 0,
  };
}

function nonNegInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.floor(value));
}

function countMarkerOccurrences(haystack: string, marker: string): number {
  if (!haystack || !marker) return 0;
  let count = 0;
  let from = 0;
  while (from < haystack.length) {
    const idx = haystack.indexOf(marker, from);
    if (idx < 0) break;
    count += 1;
    from = idx + marker.length;
  }
  return count;
}

function eventTextBlob(event: AgentToolLoopEvent): string {
  if (event.kind === "tool_result") {
    const parts: string[] = [event.content ?? ""];
    if (event.data && typeof event.data === "object") {
      const data = event.data;
      for (const key of ["stdout", "stderr", "output", "message", "detail"] as const) {
        const value = data[key];
        if (typeof value === "string" && value) parts.push(value);
      }
    }
    return parts.join("\n");
  }
  if (event.kind === "run_event") {
    const detail =
      typeof (event.event as { detail?: unknown })?.detail === "string"
        ? String((event.event as { detail?: string }).detail)
        : "";
    const message =
      typeof (event.event as { message?: unknown })?.message === "string"
        ? String((event.event as { message?: string }).message)
        : "";
    return `${detail}\n${message}`;
  }
  if (event.kind === "stuck_loop") {
    return JSON.stringify(event.intervention ?? {});
  }
  if (event.kind === "coding_discipline") {
    return String(event.nudge ?? "");
  }
  return "";
}

/**
 * Count V30 ceiling markers in trajectory / tool-loop events.
 * Works before Track A/B land structured result fields.
 */
export function v30CeilingTelemetryFromEvents(
  events: readonly AgentToolLoopEvent[],
): V30CeilingTelemetry {
  const out = emptyV30CeilingTelemetry();
  for (const event of events) {
    const text = eventTextBlob(event);
    if (!text) continue;
    out.testHangKills += countMarkerOccurrences(
      text,
      V30_TOOL_OUTPUT_MARKERS.testHang,
    );
    out.bashMutationEdits += countMarkerOccurrences(
      text,
      V30_TOOL_OUTPUT_MARKERS.bashMutation,
    );
    out.zeroEditGuardTriggers += countMarkerOccurrences(
      text,
      V30_TOOL_OUTPUT_MARKERS.repeatedFailure,
    );
    out.zeroEditGuardTriggers += countMarkerOccurrences(
      text,
      V30_TOOL_OUTPUT_MARKERS.zeroEditGuard,
    );
    out.bestCheckpointRestores += countMarkerOccurrences(
      text,
      V30_TOOL_OUTPUT_MARKERS.bestCheckpoint,
    );
    out.preFinishGateTriggers += countMarkerOccurrences(
      text,
      V30_TOOL_OUTPUT_MARKERS.preFinishGate,
    );
  }
  return out;
}

/**
 * Read optional V30 counters from a structured loop result (duck-typed so
 * Track C compiles before Track A/B add the fields to AgentToolLoopResult).
 */
export function v30CeilingTelemetryFromLoopStats(
  result: AgentToolLoopResult | Record<string, unknown> | null | undefined,
): Partial<V30CeilingTelemetry> {
  if (!result || typeof result !== "object") return {};
  const row = result as Record<string, unknown>;
  const out: Partial<V30CeilingTelemetry> = {};
  const best = nonNegInt(row.bestCheckpointRestores);
  const zero = nonNegInt(row.zeroEditGuardTriggers);
  const pre = nonNegInt(row.preFinishGateTriggers);
  const hang = nonNegInt(row.testHangKills);
  const bash = nonNegInt(row.bashMutationEdits);
  if (best !== undefined) out.bestCheckpointRestores = best;
  if (zero !== undefined) out.zeroEditGuardTriggers = zero;
  if (pre !== undefined) out.preFinishGateTriggers = pre;
  if (hang !== undefined) out.testHangKills = hang;
  if (bash !== undefined) out.bashMutationEdits = bash;
  return out;
}

/**
 * Merge structured loop stats with marker-derived counts.
 * Structured values win when explicitly present (including 0); markers fill gaps.
 */
export function mergeV30CeilingTelemetry(
  structured: Partial<V30CeilingTelemetry> | undefined,
  fromMarkers: V30CeilingTelemetry,
): V30CeilingTelemetry {
  const empty = emptyV30CeilingTelemetry();
  return {
    bestCheckpointRestores:
      structured?.bestCheckpointRestores ??
      fromMarkers.bestCheckpointRestores ??
      empty.bestCheckpointRestores,
    zeroEditGuardTriggers:
      structured?.zeroEditGuardTriggers ??
      fromMarkers.zeroEditGuardTriggers ??
      empty.zeroEditGuardTriggers,
    preFinishGateTriggers:
      structured?.preFinishGateTriggers ??
      fromMarkers.preFinishGateTriggers ??
      empty.preFinishGateTriggers,
    testHangKills:
      structured?.testHangKills ??
      fromMarkers.testHangKills ??
      empty.testHangKills,
    bashMutationEdits:
      structured?.bashMutationEdits ??
      fromMarkers.bashMutationEdits ??
      empty.bashMutationEdits,
  };
}

/** True when any V30 counter is present or non-zero. */
export function hasV30CeilingTelemetry(
  tel: Partial<V30CeilingTelemetry> | undefined | null,
): boolean {
  if (!tel) return false;
  return (
    tel.bestCheckpointRestores !== undefined ||
    tel.zeroEditGuardTriggers !== undefined ||
    tel.preFinishGateTriggers !== undefined ||
    tel.testHangKills !== undefined ||
    tel.bashMutationEdits !== undefined
  );
}

/** Concise Markdown summary line for V30 ceiling counters. */
export function formatV30CeilingTelemetryLine(
  tel: Partial<V30CeilingTelemetry> | undefined | null,
  opts?: { label?: string },
): string {
  const label = opts?.label ?? "Path C V30 ceiling";
  const v = {
    bestCheckpointRestores: tel?.bestCheckpointRestores ?? 0,
    zeroEditGuardTriggers: tel?.zeroEditGuardTriggers ?? 0,
    preFinishGateTriggers: tel?.preFinishGateTriggers ?? 0,
    testHangKills: tel?.testHangKills ?? 0,
    bashMutationEdits: tel?.bashMutationEdits ?? 0,
  };
  return (
    `- **${label}**: bestCheckpointRestores=${v.bestCheckpointRestores},` +
    ` zeroEditGuardTriggers=${v.zeroEditGuardTriggers},` +
    ` preFinishGateTriggers=${v.preFinishGateTriggers},` +
    ` testHangKills=${v.testHangKills},` +
    ` bashMutationEdits=${v.bashMutationEdits}`
  );
}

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
  const structuredV30 = v30CeilingTelemetryFromLoopStats(result);
  const markerV30 = v30CeilingTelemetryFromEvents(allEvents);
  const v30 = mergeV30CeilingTelemetry(structuredV30, markerV30);
  const hasV30 =
    hasV30CeilingTelemetry(structuredV30) ||
    v30.bestCheckpointRestores > 0 ||
    v30.zeroEditGuardTriggers > 0 ||
    v30.preFinishGateTriggers > 0 ||
    v30.testHangKills > 0 ||
    v30.bashMutationEdits > 0;
  const structuredX6 = x6LiveTelemetryFromLoopStats(result);
  const markerX6 = x6LiveTelemetryFromEvents(allEvents);
  const x6 = mergeX6LiveTelemetry(structuredX6, markerX6);
  const hasX6 =
    hasX6LiveTelemetry(structuredX6) ||
    x6.adaptiveComped > 0 ||
    x6.adaptiveCharsSaved > 0 ||
    x6.oscillationBlocks > 0 ||
    x6.runtimeVerifyTriggers > 0 ||
    x6.symbolGraphPivots > 0 ||
    x6.protectedFileReverts > 0;
  // X7-A duck-type: cleanContextCriticTriggers may land on the loop result
  // (or nested telemetry / verifierMetrics). Safe before and after X7-A.
  const resultRow = result as unknown as Record<string, unknown>;
  const nestedTel =
    resultRow.telemetry !== null &&
    typeof resultRow.telemetry === "object" &&
    !Array.isArray(resultRow.telemetry)
      ? (resultRow.telemetry as Record<string, unknown>)
      : null;
  const nestedVerifier =
    resultRow.verifierMetrics !== null &&
    typeof resultRow.verifierMetrics === "object" &&
    !Array.isArray(resultRow.verifierMetrics)
      ? (resultRow.verifierMetrics as Record<string, unknown>)
      : null;
  const rawCritic =
    resultRow.cleanContextCriticTriggers ??
    nestedTel?.cleanContextCriticTriggers ??
    nestedVerifier?.cleanContextCriticTriggers;
  const cleanContextCriticTriggers =
    typeof rawCritic === "number" && Number.isFinite(rawCritic)
      ? Math.max(0, Math.floor(rawCritic))
      : undefined;
  const x2Adoption = x2AdoptionFromLoopMetrics(result.x2Adoption);
  const x3Adoption = normalizeX3AdoptionTelemetry(
    (result as { x3Adoption?: unknown }).x3Adoption,
  );
  // X14 / X14.1 duck-typed loop counters (structured result fields).
  const midLoopCoverageNudges = nonNegInt(resultRow.midLoopCoverageNudges);
  const postGreenAdhocNudges = nonNegInt(resultRow.postGreenAdhocNudges);
  const lastGreenTerminalRestores = nonNegInt(
    resultRow.lastGreenTerminalRestores,
  );
  const missingTypesPivots = nonNegInt(resultRow.missingTypesPivots);
  const crossFileTunnelPivots = nonNegInt(resultRow.crossFileTunnelPivots);
  const lastGreenRestoredRaw = resultRow.lastGreenRestored;
  const lastGreenRestored =
    typeof lastGreenRestoredRaw === "boolean"
      ? lastGreenRestoredRaw
      : lastGreenTerminalRestores !== undefined && lastGreenTerminalRestores > 0
        ? true
        : lastGreenTerminalRestores !== undefined
          ? false
          : undefined;
  // Marker / event fallbacks when structured fields are absent (trajectory replay).
  let markerMissingTypes = 0;
  let markerCrossFileTunnel = 0;
  let markerMidLoopCoverage = 0;
  let markerPostGreenAdhoc = 0;
  let markerLastGreenRestores = 0;
  for (const event of allEvents) {
    if (event.kind === "missing_types_pivot") markerMissingTypes += 1;
    else if (event.kind === "cross_file_tunnel_pivot") markerCrossFileTunnel += 1;
    else if (event.kind === "mid_loop_coverage_gap") markerMidLoopCoverage += 1;
    else if (event.kind === "last_green_recovery" && event.restored) {
      markerLastGreenRestores += 1;
    } else {
      const text = eventTextBlob(event);
      if (text.includes("[MISSING_TYPES_PIVOT]")) markerMissingTypes += 1;
      if (text.includes("[CROSS_FILE_TUNNEL_PIVOT]")) markerCrossFileTunnel += 1;
      if (text.includes("[MID_LOOP_COVERAGE_GAP]")) markerMidLoopCoverage += 1;
      if (text.includes("[POST_GREEN_ADHOC_NUDGE]")) markerPostGreenAdhoc += 1;
      if (text.includes("[LAST_GREEN_RECOVERY]")) markerLastGreenRestores += 1;
    }
  }
  const hasX14 =
    midLoopCoverageNudges !== undefined ||
    postGreenAdhocNudges !== undefined ||
    lastGreenTerminalRestores !== undefined ||
    missingTypesPivots !== undefined ||
    crossFileTunnelPivots !== undefined ||
    lastGreenRestored !== undefined ||
    markerMissingTypes > 0 ||
    markerCrossFileTunnel > 0 ||
    markerMidLoopCoverage > 0 ||
    markerPostGreenAdhoc > 0 ||
    markerLastGreenRestores > 0;
  const resolvedMidLoop =
    midLoopCoverageNudges ??
    (hasX14 || markerMidLoopCoverage > 0 ? markerMidLoopCoverage : undefined);
  const resolvedPostGreenAdhoc =
    postGreenAdhocNudges ??
    (hasX14 || markerPostGreenAdhoc > 0 ? markerPostGreenAdhoc : undefined);
  const resolvedLastGreenRestores =
    lastGreenTerminalRestores ??
    (hasX14 || markerLastGreenRestores > 0
      ? markerLastGreenRestores
      : undefined);
  const resolvedMissingTypes =
    missingTypesPivots ??
    (hasX14 || markerMissingTypes > 0 ? markerMissingTypes : undefined);
  const resolvedCrossFile =
    crossFileTunnelPivots ??
    (hasX14 || markerCrossFileTunnel > 0 ? markerCrossFileTunnel : undefined);
  const resolvedLastGreenRestored =
    lastGreenRestored ??
    (resolvedLastGreenRestores !== undefined
      ? resolvedLastGreenRestores > 0
      : undefined);
  const outputTokens = result.usage.outputTokens;
  const totalTokens =
    (Number.isFinite(inputTokens) ? inputTokens : 0) +
    (Number.isFinite(outputTokens) ? outputTokens : 0);
  const hasCacheRead =
    promptCacheHitTokens > 0 ||
    result.usage.cacheReadInputTokens !== undefined;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    toolCalls: result.usage.toolCalls,
    ...(hasCacheRead
      ? {
          promptCacheHitTokens,
          cacheReadTokens: promptCacheHitTokens,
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
    ...(hasV30
      ? {
          bestCheckpointRestores: v30.bestCheckpointRestores,
          zeroEditGuardTriggers: v30.zeroEditGuardTriggers,
          preFinishGateTriggers: v30.preFinishGateTriggers,
          testHangKills: v30.testHangKills,
          bashMutationEdits: v30.bashMutationEdits,
        }
      : {}),
    ...(hasX6
      ? {
          adaptiveComped: x6.adaptiveComped,
          adaptiveCharsSaved: x6.adaptiveCharsSaved,
          oscillationBlocks: x6.oscillationBlocks,
          runtimeVerifyTriggers: x6.runtimeVerifyTriggers,
          symbolGraphPivots: x6.symbolGraphPivots,
          protectedFileReverts: x6.protectedFileReverts,
        }
      : {}),
    ...(cleanContextCriticTriggers !== undefined
      ? { cleanContextCriticTriggers: cleanContextCriticTriggers ?? 0 }
      : {}),
    ...(resolvedLastGreenRestored !== undefined
      ? { lastGreenRestored: resolvedLastGreenRestored }
      : {}),
    ...(resolvedLastGreenRestores !== undefined
      ? { lastGreenTerminalRestores: resolvedLastGreenRestores }
      : {}),
    ...(resolvedMidLoop !== undefined
      ? { midLoopCoverageNudges: resolvedMidLoop }
      : {}),
    ...(resolvedPostGreenAdhoc !== undefined
      ? { postGreenAdhocNudges: resolvedPostGreenAdhoc }
      : {}),
    ...(resolvedMissingTypes !== undefined
      ? { missingTypesPivots: resolvedMissingTypes }
      : {}),
    ...(resolvedCrossFile !== undefined
      ? { crossFileTunnelPivots: resolvedCrossFile }
      : {}),
    ...(hasSpecVerifier && specVerifier ? { specVerifier } : {}),
    ...(x2Adoption ? { x2Adoption } : {}),
    ...(x3Adoption ? { x3Adoption } : {}),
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
  const bestCheckpointRestores =
    (a.bestCheckpointRestores ?? 0) + (b.bestCheckpointRestores ?? 0);
  const zeroEditGuardTriggers =
    (a.zeroEditGuardTriggers ?? 0) + (b.zeroEditGuardTriggers ?? 0);
  const preFinishGateTriggers =
    (a.preFinishGateTriggers ?? 0) + (b.preFinishGateTriggers ?? 0);
  const testHangKills = (a.testHangKills ?? 0) + (b.testHangKills ?? 0);
  const bashMutationEdits =
    (a.bashMutationEdits ?? 0) + (b.bashMutationEdits ?? 0);
  const cleanContextCriticTriggers =
    (a.cleanContextCriticTriggers ?? 0) + (b.cleanContextCriticTriggers ?? 0);
  const adaptiveComped = (a.adaptiveComped ?? 0) + (b.adaptiveComped ?? 0);
  const adaptiveCharsSaved =
    (a.adaptiveCharsSaved ?? 0) + (b.adaptiveCharsSaved ?? 0);
  const oscillationBlocks =
    (a.oscillationBlocks ?? 0) + (b.oscillationBlocks ?? 0);
  const runtimeVerifyTriggers =
    (a.runtimeVerifyTriggers ?? 0) + (b.runtimeVerifyTriggers ?? 0);
  const symbolGraphPivots =
    (a.symbolGraphPivots ?? 0) + (b.symbolGraphPivots ?? 0);
  const protectedFileReverts =
    (a.protectedFileReverts ?? 0) + (b.protectedFileReverts ?? 0);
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
  const x2Adoption = mergeX2AdoptionTelemetry(a.x2Adoption, b.x2Adoption);
  const x3Adoption = mergeX3AdoptionTelemetry(a.x3Adoption, b.x3Adoption);
  const midLoopCoverageNudges =
    (a.midLoopCoverageNudges ?? 0) + (b.midLoopCoverageNudges ?? 0);
  const postGreenAdhocNudges =
    (a.postGreenAdhocNudges ?? 0) + (b.postGreenAdhocNudges ?? 0);
  const lastGreenTerminalRestores =
    (a.lastGreenTerminalRestores ?? 0) + (b.lastGreenTerminalRestores ?? 0);
  const missingTypesPivots =
    (a.missingTypesPivots ?? 0) + (b.missingTypesPivots ?? 0);
  const crossFileTunnelPivots =
    (a.crossFileTunnelPivots ?? 0) + (b.crossFileTunnelPivots ?? 0);
  const lastGreenRestored =
    a.lastGreenRestored === true || b.lastGreenRestored === true;
  const totalTokens = inputTokens + outputTokens;
  const cacheReadTokens =
    (a.cacheReadTokens ?? a.promptCacheHitTokens ?? 0) +
    (b.cacheReadTokens ?? b.promptCacheHitTokens ?? 0);
  const escalated = a.escalated === true || b.escalated === true;
  const escalationRecovered =
    a.escalationRecovered === true || b.escalationRecovered === true;
  const escalationsAttempted =
    (a.escalationsAttempted ?? 0) + (b.escalationsAttempted ?? 0);
  const escalationsRecovered =
    (a.escalationsRecovered ?? 0) + (b.escalationsRecovered ?? 0);
  const escalationTokens =
    (a.escalationTokens ?? 0) + (b.escalationTokens ?? 0);
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    toolCalls,
    ...(totalCostUsd > 0 ? { totalCostUsd } : {}),
    ...(promptCacheHitTokens > 0 ||
    a.promptCacheHitTokens !== undefined ||
    b.promptCacheHitTokens !== undefined ||
    a.cacheReadTokens !== undefined ||
    b.cacheReadTokens !== undefined
      ? {
          promptCacheHitTokens,
          cacheReadTokens:
            promptCacheHitTokens > 0 ? promptCacheHitTokens : cacheReadTokens,
          cacheHitRate: cacheHitRate(inputTokens, promptCacheHitTokens),
        }
      : {}),
    ...(a.escalated !== undefined ||
    b.escalated !== undefined ||
    a.escalationRecovered !== undefined ||
    b.escalationRecovered !== undefined ||
    a.escalationsAttempted !== undefined ||
    b.escalationsAttempted !== undefined ||
    a.escalationsRecovered !== undefined ||
    b.escalationsRecovered !== undefined ||
    a.escalationTokens !== undefined ||
    b.escalationTokens !== undefined
      ? {
          escalated,
          escalationRecovered,
          escalationsAttempted,
          escalationsRecovered,
          escalationTokens,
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
    ...(a.bestCheckpointRestores !== undefined ||
    b.bestCheckpointRestores !== undefined
      ? { bestCheckpointRestores }
      : {}),
    ...(a.zeroEditGuardTriggers !== undefined ||
    b.zeroEditGuardTriggers !== undefined
      ? { zeroEditGuardTriggers }
      : {}),
    ...(a.preFinishGateTriggers !== undefined ||
    b.preFinishGateTriggers !== undefined
      ? { preFinishGateTriggers }
      : {}),
    ...(a.testHangKills !== undefined || b.testHangKills !== undefined
      ? { testHangKills }
      : {}),
    ...(a.bashMutationEdits !== undefined || b.bashMutationEdits !== undefined
      ? { bashMutationEdits }
      : {}),
    ...(a.cleanContextCriticTriggers !== undefined ||
    b.cleanContextCriticTriggers !== undefined
      ? { cleanContextCriticTriggers: cleanContextCriticTriggers ?? 0 }
      : {}),
    ...(a.adaptiveComped !== undefined || b.adaptiveComped !== undefined
      ? { adaptiveComped }
      : {}),
    ...(a.adaptiveCharsSaved !== undefined || b.adaptiveCharsSaved !== undefined
      ? { adaptiveCharsSaved }
      : {}),
    ...(a.oscillationBlocks !== undefined || b.oscillationBlocks !== undefined
      ? { oscillationBlocks }
      : {}),
    ...(a.runtimeVerifyTriggers !== undefined ||
    b.runtimeVerifyTriggers !== undefined
      ? { runtimeVerifyTriggers }
      : {}),
    ...(a.symbolGraphPivots !== undefined || b.symbolGraphPivots !== undefined
      ? { symbolGraphPivots }
      : {}),
    ...(a.protectedFileReverts !== undefined ||
    b.protectedFileReverts !== undefined
      ? { protectedFileReverts }
      : {}),
    ...(specVerifier ? { specVerifier } : {}),
    ...(tierUsage ? { tierUsage } : {}),
    ...(x2Adoption ? { x2Adoption } : {}),
    ...(x3Adoption ? { x3Adoption } : {}),
    ...(a.lastGreenRestored !== undefined || b.lastGreenRestored !== undefined
      ? { lastGreenRestored }
      : {}),
    ...(a.lastGreenTerminalRestores !== undefined ||
    b.lastGreenTerminalRestores !== undefined
      ? { lastGreenTerminalRestores }
      : {}),
    ...(a.midLoopCoverageNudges !== undefined ||
    b.midLoopCoverageNudges !== undefined
      ? { midLoopCoverageNudges }
      : {}),
    ...(a.postGreenAdhocNudges !== undefined ||
    b.postGreenAdhocNudges !== undefined
      ? { postGreenAdhocNudges }
      : {}),
    ...(a.missingTypesPivots !== undefined || b.missingTypesPivots !== undefined
      ? { missingTypesPivots }
      : {}),
    ...(a.crossFileTunnelPivots !== undefined ||
    b.crossFileTunnelPivots !== undefined
      ? { crossFileTunnelPivots }
      : {}),
  };
}
