/**
 * Aggregate DiffVerifier trajectory events into verifierMetrics counters.
 * Kept in-agent-tool-loop so the loop can always attach metrics without
 * depending on evals/.
 */

import type { AgentToolLoopEvent } from "../types.js";
import type { AgentToolLoopVerifierMetrics } from "./types.js";

export function emptyVerifierMetrics(): AgentToolLoopVerifierMetrics {
  return {
    checksRun: 0,
    failuresCaught: 0,
    repairsSucceeded: 0,
    tscSkippedCount: 0,
  };
}

/**
 * - checksRun: `deterministic` / `clean_context` phases
 * - failuresCaught: checks where passed === false
 * - repairsSucceeded: `approved` after at least one `repair_injected`
 * - tscSkippedCount: reports with typecheckSkipped
 */
export function verifierMetricsFromEvents(
  events: readonly AgentToolLoopEvent[],
): AgentToolLoopVerifierMetrics {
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
      }
    } else if (event.phase === "repair_injected") {
      sawRepairInjected = true;
    } else if (event.phase === "approved" && sawRepairInjected) {
      metrics.repairsSucceeded += 1;
      sawRepairInjected = false;
    }
  }
  return metrics;
}
