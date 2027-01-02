/**
 * X6-B — Persist / render X6 live-loop telemetry across evals.
 *
 * Counters originate on AgentToolLoopResult once X6-A lands. This module
 * duck-types them with optional chaining so evals compile and stay green
 * both before and after X6-A merges. Marker fallbacks cover partial wiring.
 */

import type { AgentToolLoopEvent, AgentToolLoopResult } from "../services/agent-tool-loop/index.js";

/** X6 live-loop counters (always non-negative integers when present). */
export type X6LiveTelemetry = {
  /** X5-D adaptive turn-budget compaction applications. */
  adaptiveComped: number;
  /** X5-D approximate characters saved by adaptive compaction. */
  adaptiveCharsSaved: number;
  /** A→B→A edit oscillation breaker blocks. */
  oscillationBlocks: number;
  /** X5-C RuntimeVerifier invocations via capability bridge. */
  runtimeVerifyTriggers: number;
  /** X5-C SymbolGraph impact / pivot lookups via capability bridge. */
  symbolGraphPivots: number;
  /** X5-A protected-path bash auto-reverts. */
  protectedFileReverts: number;
};

/** Tool-output / directive markers emitted by X5-A / X6-A once wired. */
export const X6_LIVE_TOOL_OUTPUT_MARKERS = {
  oscillation: "[OSCILLATION_DETECTED",
  protectedRevert: "[PROTECTED_FILE] Reverted",
  runtimeVerify: "[RUNTIME_VERIFY",
  symbolGraphPivot: "[SYMBOL_GRAPH_PIVOT",
} as const;

export function emptyX6LiveTelemetry(): X6LiveTelemetry {
  return {
    adaptiveComped: 0,
    adaptiveCharsSaved: 0,
    oscillationBlocks: 0,
    runtimeVerifyTriggers: 0,
    symbolGraphPivots: 0,
    protectedFileReverts: 0,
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
 * Read optional X6 counters from a structured loop result (duck-typed so
 * X6-B compiles before X6-A adds the fields to AgentToolLoopResult).
 */
export function x6LiveTelemetryFromLoopStats(
  result: AgentToolLoopResult | Record<string, unknown> | null | undefined,
): Partial<X6LiveTelemetry> {
  if (!result || typeof result !== "object") return {};
  const row = result as Record<string, unknown>;
  // Prefer top-level fields; also accept a nested `x6Live` / `telemetry` bag
  // when X6-A groups counters.
  const nested =
    (row.x6Live && typeof row.x6Live === "object"
      ? (row.x6Live as Record<string, unknown>)
      : null) ??
    (row.telemetry && typeof row.telemetry === "object"
      ? (row.telemetry as Record<string, unknown>)
      : null);
  const sources: Record<string, unknown>[] = nested ? [row, nested] : [row];
  const out: Partial<X6LiveTelemetry> = {};
  for (const src of sources) {
    const adaptiveComped = nonNegInt(src.adaptiveComped);
    const adaptiveCharsSaved = nonNegInt(src.adaptiveCharsSaved);
    const oscillationBlocks = nonNegInt(src.oscillationBlocks);
    const runtimeVerifyTriggers = nonNegInt(src.runtimeVerifyTriggers);
    const symbolGraphPivots = nonNegInt(src.symbolGraphPivots);
    const protectedFileReverts = nonNegInt(src.protectedFileReverts);
    if (adaptiveComped !== undefined) out.adaptiveComped = adaptiveComped;
    if (adaptiveCharsSaved !== undefined) {
      out.adaptiveCharsSaved = adaptiveCharsSaved;
    }
    if (oscillationBlocks !== undefined) out.oscillationBlocks = oscillationBlocks;
    if (runtimeVerifyTriggers !== undefined) {
      out.runtimeVerifyTriggers = runtimeVerifyTriggers;
    }
    if (symbolGraphPivots !== undefined) out.symbolGraphPivots = symbolGraphPivots;
    if (protectedFileReverts !== undefined) {
      out.protectedFileReverts = protectedFileReverts;
    }
  }
  return out;
}

/** Count X6 markers in trajectory / tool-loop events (pre-X6-A fallback). */
export function x6LiveTelemetryFromEvents(
  events: readonly AgentToolLoopEvent[],
): X6LiveTelemetry {
  const out = emptyX6LiveTelemetry();
  for (const event of events) {
    const text = eventTextBlob(event);
    if (!text) continue;
    out.oscillationBlocks += countMarkerOccurrences(
      text,
      X6_LIVE_TOOL_OUTPUT_MARKERS.oscillation,
    );
    out.protectedFileReverts += countMarkerOccurrences(
      text,
      X6_LIVE_TOOL_OUTPUT_MARKERS.protectedRevert,
    );
    out.runtimeVerifyTriggers += countMarkerOccurrences(
      text,
      X6_LIVE_TOOL_OUTPUT_MARKERS.runtimeVerify,
    );
    out.symbolGraphPivots += countMarkerOccurrences(
      text,
      X6_LIVE_TOOL_OUTPUT_MARKERS.symbolGraphPivot,
    );
  }
  return out;
}

/**
 * Merge structured loop stats with marker-derived counts.
 * Structured values win when explicitly present (including 0); markers fill gaps.
 */
export function mergeX6LiveTelemetry(
  structured: Partial<X6LiveTelemetry> | undefined,
  fromMarkers: X6LiveTelemetry,
): X6LiveTelemetry {
  const empty = emptyX6LiveTelemetry();
  return {
    adaptiveComped:
      structured?.adaptiveComped ??
      fromMarkers.adaptiveComped ??
      empty.adaptiveComped,
    adaptiveCharsSaved:
      structured?.adaptiveCharsSaved ??
      fromMarkers.adaptiveCharsSaved ??
      empty.adaptiveCharsSaved,
    oscillationBlocks:
      structured?.oscillationBlocks ??
      fromMarkers.oscillationBlocks ??
      empty.oscillationBlocks,
    runtimeVerifyTriggers:
      structured?.runtimeVerifyTriggers ??
      fromMarkers.runtimeVerifyTriggers ??
      empty.runtimeVerifyTriggers,
    symbolGraphPivots:
      structured?.symbolGraphPivots ??
      fromMarkers.symbolGraphPivots ??
      empty.symbolGraphPivots,
    protectedFileReverts:
      structured?.protectedFileReverts ??
      fromMarkers.protectedFileReverts ??
      empty.protectedFileReverts,
  };
}

/** True when any X6 counter is present (including explicit 0). */
export function hasX6LiveTelemetry(
  tel: Partial<X6LiveTelemetry> | undefined | null,
): boolean {
  if (!tel) return false;
  return (
    tel.adaptiveComped !== undefined ||
    tel.adaptiveCharsSaved !== undefined ||
    tel.oscillationBlocks !== undefined ||
    tel.runtimeVerifyTriggers !== undefined ||
    tel.symbolGraphPivots !== undefined ||
    tel.protectedFileReverts !== undefined
  );
}

/** Concise Markdown summary line for X6 live-loop counters. */
export function formatX6LiveTelemetryLine(
  tel: Partial<X6LiveTelemetry> | undefined | null,
  opts?: { label?: string },
): string {
  const label = opts?.label ?? "X6 Live Telemetry";
  const v = {
    adaptiveComped: tel?.adaptiveComped ?? 0,
    adaptiveCharsSaved: tel?.adaptiveCharsSaved ?? 0,
    oscillationBlocks: tel?.oscillationBlocks ?? 0,
    runtimeVerifyTriggers: tel?.runtimeVerifyTriggers ?? 0,
    symbolGraphPivots: tel?.symbolGraphPivots ?? 0,
    protectedFileReverts: tel?.protectedFileReverts ?? 0,
  };
  return (
    `- **${label}**: adaptiveComped=${v.adaptiveComped},` +
    ` adaptiveCharsSaved=${v.adaptiveCharsSaved},` +
    ` oscillationBlocks=${v.oscillationBlocks},` +
    ` runtimeVerifyTriggers=${v.runtimeVerifyTriggers},` +
    ` symbolGraphPivots=${v.symbolGraphPivots},` +
    ` protectedFileReverts=${v.protectedFileReverts}`
  );
}

/** Sum two partial X6 bags (missing → 0). */
export function sumX6LiveTelemetry(
  a: Partial<X6LiveTelemetry> | undefined,
  b: Partial<X6LiveTelemetry> | undefined,
): X6LiveTelemetry {
  return {
    adaptiveComped: (a?.adaptiveComped ?? 0) + (b?.adaptiveComped ?? 0),
    adaptiveCharsSaved:
      (a?.adaptiveCharsSaved ?? 0) + (b?.adaptiveCharsSaved ?? 0),
    oscillationBlocks:
      (a?.oscillationBlocks ?? 0) + (b?.oscillationBlocks ?? 0),
    runtimeVerifyTriggers:
      (a?.runtimeVerifyTriggers ?? 0) + (b?.runtimeVerifyTriggers ?? 0),
    symbolGraphPivots:
      (a?.symbolGraphPivots ?? 0) + (b?.symbolGraphPivots ?? 0),
    protectedFileReverts:
      (a?.protectedFileReverts ?? 0) + (b?.protectedFileReverts ?? 0),
  };
}

/**
 * Extract X6 counters from a trajectory / JSONL record.
 * Prefers structured fields; falls back to scanning tool output previews
 * (+ verifierSummary / errorSummary) for markers.
 */
export function extractX6LiveFromTrajectory(
  record: Record<string, unknown>,
): X6LiveTelemetry {
  const structured = x6LiveTelemetryFromLoopStats(record);
  let markerOscillation = 0;
  let markerProtected = 0;
  let markerRuntime = 0;
  let markerSymbol = 0;
  const toolCalls = Array.isArray(record.toolCalls) ? record.toolCalls : [];
  for (const call of toolCalls) {
    if (!call || typeof call !== "object") continue;
    const preview =
      typeof (call as { outputPreview?: unknown }).outputPreview === "string"
        ? String((call as { outputPreview?: string }).outputPreview)
        : "";
    markerOscillation += countMarkerOccurrences(
      preview,
      X6_LIVE_TOOL_OUTPUT_MARKERS.oscillation,
    );
    markerProtected += countMarkerOccurrences(
      preview,
      X6_LIVE_TOOL_OUTPUT_MARKERS.protectedRevert,
    );
    markerRuntime += countMarkerOccurrences(
      preview,
      X6_LIVE_TOOL_OUTPUT_MARKERS.runtimeVerify,
    );
    markerSymbol += countMarkerOccurrences(
      preview,
      X6_LIVE_TOOL_OUTPUT_MARKERS.symbolGraphPivot,
    );
  }
  const summaryBlob = [
    typeof record.verifierSummary === "string" ? record.verifierSummary : "",
    typeof record.errorSummary === "string" ? record.errorSummary : "",
  ].join("\n");
  markerOscillation += countMarkerOccurrences(
    summaryBlob,
    X6_LIVE_TOOL_OUTPUT_MARKERS.oscillation,
  );
  markerProtected += countMarkerOccurrences(
    summaryBlob,
    X6_LIVE_TOOL_OUTPUT_MARKERS.protectedRevert,
  );
  markerRuntime += countMarkerOccurrences(
    summaryBlob,
    X6_LIVE_TOOL_OUTPUT_MARKERS.runtimeVerify,
  );
  markerSymbol += countMarkerOccurrences(
    summaryBlob,
    X6_LIVE_TOOL_OUTPUT_MARKERS.symbolGraphPivot,
  );

  return mergeX6LiveTelemetry(structured, {
    adaptiveComped: 0,
    adaptiveCharsSaved: 0,
    oscillationBlocks: markerOscillation,
    runtimeVerifyTriggers: markerRuntime,
    symbolGraphPivots: markerSymbol,
    protectedFileReverts: markerProtected,
  });
}
