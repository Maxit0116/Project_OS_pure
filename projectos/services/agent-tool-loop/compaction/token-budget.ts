/**
 * Lightweight deterministic token estimator for compaction thresholds (AG-05).
 *
 * Uses a chars/4 heuristic (common for English-ish code + prose) so offline
 * tests do not need a tokenizer dependency. Callers can still pass observed
 * model usage separately when available.
 */

import type {
  CompactionSessionState,
  CompactionTurn,
  TokenBudgetConfig,
  TokenEstimate,
} from "./types.js";
import { DEFAULT_TOKEN_BUDGET } from "./types.js";

/** Rough tokens ≈ ceil(chars / 4), minimum 1 for non-empty strings. */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateTurnTokens(turn: CompactionTurn): number {
  let total = estimateTokensFromText(turn.content);
  if (turn.toolName) total += estimateTokensFromText(turn.toolName);
  if (turn.modifiedFiles) {
    for (const path of turn.modifiedFiles) {
      total += estimateTokensFromText(path);
    }
  }
  if (turn.decisions) {
    for (const decision of turn.decisions) {
      total += estimateTokensFromText(decision);
    }
  }
  return total;
}

export function mergeBudget(
  partial?: Partial<TokenBudgetConfig>,
): TokenBudgetConfig {
  return {
    ...DEFAULT_TOKEN_BUDGET,
    ...partial,
  };
}

export function thresholdTokens(budget: TokenBudgetConfig): number {
  return Math.floor(budget.contextWindowTokens * budget.thresholdRatio);
}

export function estimateSessionTokens(
  state: CompactionSessionState,
  budgetPartial?: Partial<TokenBudgetConfig>,
): TokenEstimate {
  const budget = mergeBudget(budgetPartial);
  const byTurn = state.turns.map((turn) => ({
    turn: turn.turn,
    tokens: estimateTurnTokens(turn),
  }));

  // Count turns (including any embedded system_summary prompt text).
  // priorSummaries are structured state for the next compaction merge — they are
  // already represented by a system_summary turn when present, so do not add them
  // again (avoids double-counting across generations).
  let totalTokens = byTurn.reduce((sum, row) => sum + row.tokens, 0);
  totalTokens += estimateTokensFromText(state.goal);
  if (state.constraints) {
    for (const c of state.constraints) {
      totalTokens += estimateTokensFromText(c);
    }
  }

  const threshold = thresholdTokens(budget);
  const ratioUsed =
    budget.contextWindowTokens <= 0
      ? 1
      : totalTokens / budget.contextWindowTokens;

  return {
    totalTokens,
    thresholdTokens: threshold,
    ratioUsed,
    exceedsThreshold: totalTokens >= threshold,
    byTurn,
  };
}

/** Serialize a CompactedSessionSummary to the text counted in the next window. */
export function summaryToPromptText(summary: {
  goal: string;
  constraints: string[];
  taskPlan?: unknown;
  modifiedFiles: string[];
  keyDecisions: string[];
  latestErrors: string[];
  latestTestOutput?: string;
  artifactPointers: unknown[];
  generation: number;
}): string {
  const lines = [
    "## Compacted session summary",
    `generation: ${summary.generation}`,
    `### Goal`,
    summary.goal,
    `### Constraints`,
    summary.constraints.length > 0
      ? summary.constraints.map((c) => `- ${c}`).join("\n")
      : "(none)",
    `### Modified files`,
    summary.modifiedFiles.length > 0
      ? summary.modifiedFiles.map((f) => `- ${f}`).join("\n")
      : "(none)",
    `### Key decisions`,
    summary.keyDecisions.length > 0
      ? summary.keyDecisions.map((d) => `- ${d}`).join("\n")
      : "(none)",
    `### Latest errors`,
    summary.latestErrors.length > 0
      ? summary.latestErrors.map((e) => `- ${e}`).join("\n")
      : "(none)",
  ];
  if (summary.latestTestOutput) {
    lines.push("### Latest test output", summary.latestTestOutput);
  }
  if (summary.taskPlan) {
    lines.push("### Task plan", JSON.stringify(summary.taskPlan));
  }
  if (summary.artifactPointers.length > 0) {
    lines.push(
      "### Artifact pointers",
      JSON.stringify(summary.artifactPointers),
    );
  }
  return lines.join("\n");
}
