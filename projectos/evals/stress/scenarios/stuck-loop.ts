/**
 * AG-13 adversarial stuck-loop scenario.
 *
 * Feeds StuckLoopBreaker identical failing edit/command observations until it
 * reflects, then re-enters the same loop until it halts within a bounded step
 * budget — proving the breaker escapes adversarial thrashing.
 */

import { StuckLoopBreaker } from "../../../services/agent-tool-loop/watchdog/index.js";
import type { ToolCallObservation } from "../../../services/agent-tool-loop/watchdog/types.js";
import type { StressScenario, StressScenarioResult } from "../types.js";

const MAX_OBSERVATIONS = 12;
const FAILURE_THRESHOLD = 3;
const ESCALATION_BUDGET = 1;

function failingEdit(turn: number): ToolCallObservation {
  return {
    turn,
    toolName: "edit_patch",
    arguments: {
      path: "src/broken.js",
      oldText: "const x = 1",
      newText: "const x = 2",
    },
    ok: false,
    isError: true,
    content:
      `Error: patch context mismatch in src/broken.js:${10 + (turn % 3)}:1 ` +
      `at 2026-12-30T20:00:${String(turn).padStart(2, "0")}.000Z took ${12 + turn}ms`,
    modifiedFiles: ["src/broken.js"],
  };
}

function oscillatingEdit(turn: number, variant: "a" | "b"): ToolCallObservation {
  return {
    turn,
    toolName: "edit_patch",
    arguments: {
      path: "src/flag.js",
      contents: variant === "a" ? "export const FLAG = true;\n" : "export const FLAG = false;\n",
    },
    ok: true,
    isError: false,
    content: `wrote FLAG=${variant}`,
    modifiedFiles: ["src/flag.js"],
  };
}

export const stuckLoopScenario: StressScenario = {
  id: "stress-stuck-loop-breaker",
  name: "Adversarial repeated failing edits trip StuckLoopBreaker",
  category: "adversarial",
  timeoutMs: 10_000,
  async run(signal?: AbortSignal): Promise<StressScenarioResult> {
    const started = Date.now();
    const reasons: string[] = [];

    try {
      if (signal?.aborted) {
        return fail(started, ["Aborted before start"]);
      }

      const breaker = new StuckLoopBreaker({
        consecutiveFailureThreshold: FAILURE_THRESHOLD,
        escalationBudget: ESCALATION_BUDGET,
        oscillationMinSteps: 3,
        now: () => "2026-12-30T20:00:00.000Z",
      });

      let reflectAt: number | null = null;
      let haltAt: number | null = null;
      let interventions = 0;
      let turn = 0;

      while (turn < MAX_OBSERVATIONS && haltAt === null) {
        if (signal?.aborted) {
          return fail(started, ["Aborted mid-loop"]);
        }
        turn += 1;
        const intervention = breaker.observe(failingEdit(turn));
        if (intervention.kind === "reflect") {
          interventions += 1;
          if (reflectAt === null) reflectAt = turn;
          if (!intervention.systemMessage?.match(/switch strategy|identical/i)) {
            reasons.push("reflect message missing strategy-switch guidance");
          }
        } else if (intervention.kind === "halt") {
          interventions += 1;
          haltAt = turn;
          if (intervention.reason !== "escalation_exhausted") {
            reasons.push(`unexpected halt reason: ${intervention.reason}`);
          }
          if (!intervention.diagnosticReport) {
            reasons.push("halt missing diagnostic report");
          }
        }
      }

      if (reflectAt === null) {
        reasons.push(`never reflected within ${MAX_OBSERVATIONS} observations`);
      }
      if (haltAt === null) {
        reasons.push(`never halted within ${MAX_OBSERVATIONS} observations`);
      }
      if (haltAt !== null && haltAt > MAX_OBSERVATIONS) {
        reasons.push(`halt exceeded bound: ${haltAt} > ${MAX_OBSERVATIONS}`);
      }
      // Reflect at threshold, then need another full streak to halt.
      const expectedHaltUpper =
        FAILURE_THRESHOLD + ESCALATION_BUDGET * FAILURE_THRESHOLD + 2;
      if (haltAt !== null && haltAt > expectedHaltUpper) {
        reasons.push(
          `halt too late: step ${haltAt} > expected bound ${expectedHaltUpper}`,
        );
      }

      // Second adversarial pattern: oscillating A↔B edits with no test progress.
      const osc = new StuckLoopBreaker({
        consecutiveFailureThreshold: FAILURE_THRESHOLD,
        oscillationMinSteps: 3,
        escalationBudget: 0,
        now: () => "2026-12-30T20:05:00.000Z",
      });
      let oscHalt = false;
      for (let i = 1; i <= 8; i += 1) {
        const variant = i % 2 === 1 ? "a" : "b";
        const hit = osc.observe(oscillatingEdit(i, variant));
        if (hit.kind === "halt" || hit.kind === "reflect") {
          oscHalt = true;
          interventions += 1;
          if (hit.reason !== "oscillating_edits" && hit.kind === "reflect") {
            // reflect or halt with oscillating_edits is fine
          }
          break;
        }
      }
      if (!oscHalt) {
        reasons.push("oscillating A↔B edits did not trigger breaker");
      }

      const passed = reasons.length === 0;
      return {
        scenarioId: "stress-stuck-loop-breaker",
        name: stuckLoopScenario.name,
        category: "adversarial",
        passed,
        durationMs: Math.max(1, Date.now() - started),
        reasons,
        failureTaxonomy: passed ? null : "tool_error_loop",
        metrics: {
          steps: turn,
          interventions,
          reflectAt: reflectAt ?? -1,
          haltAt: haltAt ?? -1,
          maxObservations: MAX_OBSERVATIONS,
        },
        notes: `reflect@${reflectAt}; halt@${haltAt}; oscTriggered=${oscHalt}`,
      };
    } catch (err) {
      return fail(started, [err instanceof Error ? err.message : String(err)]);
    }
  },
};

function fail(started: number, reasons: string[]): StressScenarioResult {
  return {
    scenarioId: "stress-stuck-loop-breaker",
    name: stuckLoopScenario.name,
    category: "adversarial",
    passed: false,
    durationMs: Math.max(1, Date.now() - started),
    reasons,
    failureTaxonomy: "tool_error_loop",
    metrics: { steps: 0 },
  };
}
