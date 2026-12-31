/**
 * X3-B — Persist / aggregate X2 adoption telemetry across the eval pipeline.
 *
 * Counters originate on `AgentToolLoopResult.x2Adoption` (X2-A). This module
 * keeps eval-side types, merge/aggregation, and Markdown formatting so older
 * reports/trajectories without `x2Adoption` stay fully backward-compatible.
 */

import type { X2AdoptionMetrics } from "../services/agent-tool-loop/x2-adoption.js";

/** Per-run X2 adoption counters stored on EvalRunTelemetry / trajectories. */
export type EvalX2AdoptionTelemetry = {
  surgicalExactEdits: number;
  surgicalFuzzyEdits: number;
  surgicalAnchorEdits: number;
  syntaxCheckRejections: number;
  outputCompressions: number;
  cachePrefixStable: boolean;
  steeringInjections: number;
  turnCheckpoints: number;
  repoBootstrapInjected: boolean;
  repoBootstrapTokens: number;
  budgetCompactSignals: number;
  budgetPauseSignals: number;
};

/**
 * Optional forward-compat bag for X3 counters that may appear on loop results
 * later. Unknown keys are preserved as finite numbers / booleans only.
 */
export type EvalX3AdoptionTelemetry = Readonly<
  Record<string, number | boolean>
>;

/** Suite-level X2 adoption aggregates for reports / A/B scorecards. */
export type EvalX2AdoptionTotals = {
  surgicalExactEdits: number;
  surgicalFuzzyEdits: number;
  surgicalAnchorEdits: number;
  syntaxCheckRejections: number;
  outputCompressions: number;
  /** Tasks that reported cachePrefixStable === true. */
  cachePrefixStableCount: number;
  /** Tasks that reported repoBootstrapInjected === true. */
  repoBootstrapInjectedCount: number;
  /** Sum of repoBootstrapTokens across tasks that reported adoption. */
  repoBootstrapTokensSum: number;
  steeringInjections: number;
  turnCheckpoints: number;
  budgetCompactSignals: number;
  budgetPauseSignals: number;
  /** Tasks that contributed any x2Adoption object (including all-zero). */
  tasksWithX2Adoption: number;
};

export function emptyX2AdoptionTelemetry(): EvalX2AdoptionTelemetry {
  return {
    surgicalExactEdits: 0,
    surgicalFuzzyEdits: 0,
    surgicalAnchorEdits: 0,
    syntaxCheckRejections: 0,
    outputCompressions: 0,
    cachePrefixStable: true,
    steeringInjections: 0,
    turnCheckpoints: 0,
    repoBootstrapInjected: false,
    repoBootstrapTokens: 0,
    budgetCompactSignals: 0,
    budgetPauseSignals: 0,
  };
}

export function emptyX2AdoptionTotals(): EvalX2AdoptionTotals {
  return {
    surgicalExactEdits: 0,
    surgicalFuzzyEdits: 0,
    surgicalAnchorEdits: 0,
    syntaxCheckRejections: 0,
    outputCompressions: 0,
    cachePrefixStableCount: 0,
    repoBootstrapInjectedCount: 0,
    repoBootstrapTokensSum: 0,
    steeringInjections: 0,
    turnCheckpoints: 0,
    budgetCompactSignals: 0,
    budgetPauseSignals: 0,
    tasksWithX2Adoption: 0,
  };
}

function nonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Normalize unknown / partial adoption payloads (loop result, JSONL, older
 * reports). Returns undefined when input is missing/unusable so callers can
 * omit the field and preserve backward compatibility.
 */
export function normalizeX2AdoptionTelemetry(
  value: unknown,
): EvalX2AdoptionTelemetry | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  return {
    surgicalExactEdits: nonNegInt(row.surgicalExactEdits),
    surgicalFuzzyEdits: nonNegInt(row.surgicalFuzzyEdits),
    surgicalAnchorEdits: nonNegInt(row.surgicalAnchorEdits),
    syntaxCheckRejections: nonNegInt(row.syntaxCheckRejections),
    outputCompressions: nonNegInt(row.outputCompressions),
    cachePrefixStable: asBool(row.cachePrefixStable, true),
    steeringInjections: nonNegInt(row.steeringInjections),
    turnCheckpoints: nonNegInt(row.turnCheckpoints),
    repoBootstrapInjected: asBool(row.repoBootstrapInjected, false),
    repoBootstrapTokens: nonNegInt(row.repoBootstrapTokens),
    budgetCompactSignals: nonNegInt(row.budgetCompactSignals),
    budgetPauseSignals: nonNegInt(row.budgetPauseSignals),
  };
}

export function normalizeX3AdoptionTelemetry(
  value: unknown,
): EvalX3AdoptionTelemetry | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, number | boolean> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === "boolean") {
      out[key] = raw;
    } else if (typeof raw === "number" && Number.isFinite(raw)) {
      out[key] = raw;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function x2AdoptionFromLoopMetrics(
  metrics: X2AdoptionMetrics | undefined | null,
): EvalX2AdoptionTelemetry | undefined {
  return normalizeX2AdoptionTelemetry(metrics ?? undefined);
}

/** Merge two per-run adoption snapshots (Best-of-N / multi-turn). */
export function mergeX2AdoptionTelemetry(
  a: EvalX2AdoptionTelemetry | undefined,
  b: EvalX2AdoptionTelemetry | undefined,
): EvalX2AdoptionTelemetry | undefined {
  if (!a && !b) return undefined;
  const left = a ?? emptyX2AdoptionTelemetry();
  const right = b ?? emptyX2AdoptionTelemetry();
  return {
    surgicalExactEdits: left.surgicalExactEdits + right.surgicalExactEdits,
    surgicalFuzzyEdits: left.surgicalFuzzyEdits + right.surgicalFuzzyEdits,
    surgicalAnchorEdits: left.surgicalAnchorEdits + right.surgicalAnchorEdits,
    syntaxCheckRejections:
      left.syntaxCheckRejections + right.syntaxCheckRejections,
    outputCompressions: left.outputCompressions + right.outputCompressions,
    // Stable only if every contributing run stayed stable.
    cachePrefixStable: left.cachePrefixStable && right.cachePrefixStable,
    steeringInjections: left.steeringInjections + right.steeringInjections,
    turnCheckpoints: left.turnCheckpoints + right.turnCheckpoints,
    repoBootstrapInjected:
      left.repoBootstrapInjected || right.repoBootstrapInjected,
    repoBootstrapTokens: left.repoBootstrapTokens + right.repoBootstrapTokens,
    budgetCompactSignals: left.budgetCompactSignals + right.budgetCompactSignals,
    budgetPauseSignals: left.budgetPauseSignals + right.budgetPauseSignals,
  };
}

export function mergeX3AdoptionTelemetry(
  a: EvalX3AdoptionTelemetry | undefined,
  b: EvalX3AdoptionTelemetry | undefined,
): EvalX3AdoptionTelemetry | undefined {
  if (!a && !b) return undefined;
  const out: Record<string, number | boolean> = { ...(a ?? {}) };
  for (const [key, value] of Object.entries(b ?? {})) {
    const prev = out[key];
    if (typeof value === "boolean") {
      out[key] = typeof prev === "boolean" ? prev || value : value;
    } else if (typeof value === "number") {
      out[key] = (typeof prev === "number" ? prev : 0) + value;
    }
  }
  return out;
}

/** Fold one task's adoption into suite totals (no-op when absent). */
export function accumulateX2AdoptionTotals(
  totals: EvalX2AdoptionTotals,
  adoption: EvalX2AdoptionTelemetry | undefined,
): void {
  if (!adoption) return;
  totals.tasksWithX2Adoption += 1;
  totals.surgicalExactEdits += adoption.surgicalExactEdits;
  totals.surgicalFuzzyEdits += adoption.surgicalFuzzyEdits;
  totals.surgicalAnchorEdits += adoption.surgicalAnchorEdits;
  totals.syntaxCheckRejections += adoption.syntaxCheckRejections;
  totals.outputCompressions += adoption.outputCompressions;
  if (adoption.cachePrefixStable) totals.cachePrefixStableCount += 1;
  if (adoption.repoBootstrapInjected) totals.repoBootstrapInjectedCount += 1;
  totals.repoBootstrapTokensSum += adoption.repoBootstrapTokens;
  totals.steeringInjections += adoption.steeringInjections;
  totals.turnCheckpoints += adoption.turnCheckpoints;
  totals.budgetCompactSignals += adoption.budgetCompactSignals;
  totals.budgetPauseSignals += adoption.budgetPauseSignals;
}

export function x2CachePrefixStableRate(
  totals: EvalX2AdoptionTotals | undefined,
): number {
  if (!totals || totals.tasksWithX2Adoption <= 0) return 0;
  return totals.cachePrefixStableCount / totals.tasksWithX2Adoption;
}

export function x2RepoBootstrapInjectedRate(
  totals: EvalX2AdoptionTotals | undefined,
): number {
  if (!totals || totals.tasksWithX2Adoption <= 0) return 0;
  return totals.repoBootstrapInjectedCount / totals.tasksWithX2Adoption;
}

export function x2RepoBootstrapTokensAvg(
  totals: EvalX2AdoptionTotals | undefined,
): number {
  if (!totals || totals.tasksWithX2Adoption <= 0) return 0;
  return totals.repoBootstrapTokensSum / totals.tasksWithX2Adoption;
}

export function hasX2AdoptionTotals(
  totals: EvalX2AdoptionTotals | undefined | null,
): boolean {
  return Boolean(totals && totals.tasksWithX2Adoption > 0);
}

/** Compact one-line Markdown summary for eval / A/B reports. */
export function formatX2AdoptionTelemetryLine(
  totals: EvalX2AdoptionTotals | undefined,
  opts?: { label?: string },
): string {
  const label = opts?.label ?? "X2 adoption";
  if (!hasX2AdoptionTotals(totals)) {
    return `- **${label}**: _(none)_`;
  }
  const t = totals!;
  const cacheRate = (x2CachePrefixStableRate(t) * 100).toFixed(1);
  const bootstrapRate = (x2RepoBootstrapInjectedRate(t) * 100).toFixed(1);
  const bootstrapAvg = x2RepoBootstrapTokensAvg(t);
  return (
    `- **${label}**: surgicalExact=${t.surgicalExactEdits}` +
    ` surgicalFuzzy=${t.surgicalFuzzyEdits}` +
    ` surgicalAnchor=${t.surgicalAnchorEdits}` +
    ` syntaxCheckRejections=${t.syntaxCheckRejections}` +
    ` outputCompressions=${t.outputCompressions}` +
    ` cachePrefixStable=${cacheRate}%` +
    ` repoBootstrapInjected=${bootstrapRate}%` +
    ` repoBootstrapTokensAvg=${Number.isInteger(bootstrapAvg) ? bootstrapAvg : bootstrapAvg.toFixed(1)}` +
    ` (n=${t.tasksWithX2Adoption})`
  );
}

/** Extract x2Adoption from a trajectory-like record (structured field only). */
export function extractX2AdoptionFromTrajectory(
  record: unknown,
): EvalX2AdoptionTelemetry | undefined {
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    return undefined;
  }
  const row = record as Record<string, unknown>;
  return normalizeX2AdoptionTelemetry(row.x2Adoption);
}

/** Extract optional x3Adoption bag from a trajectory-like record. */
export function extractX3AdoptionFromTrajectory(
  record: unknown,
): EvalX3AdoptionTelemetry | undefined {
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    return undefined;
  }
  const row = record as Record<string, unknown>;
  return normalizeX3AdoptionTelemetry(row.x3Adoption);
}
