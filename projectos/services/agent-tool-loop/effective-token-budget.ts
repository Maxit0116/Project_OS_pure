/**
 * Path C V15-1 — KV-cache-aware effective token budget.
 *
 * Live V14 A/B showed 11/12 large-repo / real-repo-replay tasks hitting the
 * raw 150k cumulative ceiling even though ~86% of input tokens were KV-cache
 * hits (~21k uncached). Counting cache hits at 100% aborted the loop before
 * `zeroDiffFinishGate` / DiffVerifier repair could fire.
 *
 * Effective cost weights cache hits at 10% (provider-typical relative cost):
 *   effective = (input - cached) + round(cached * 0.1) + output
 * When cache telemetry is absent, fall back to raw input+output.
 */

/** Relative cost weight of a KV-cache hit vs a fresh input token. */
export const KV_CACHE_HIT_COST_RATIO = 0.1;

/**
 * Extra turns reserved so a zero-diff finish nudge or DiffVerifier repair
 * can complete even when the effective budget is already exhausted.
 */
export const FINISH_REPAIR_GRACE_TURNS = 2;

/**
 * Soft token cushion granted with finish/repair grace (in *effective* tokens).
 * Keeps one more model turn + tool round from being killed mid-repair.
 */
export const FINISH_REPAIR_GRACE_TOKENS = 24_000;

export type AgentStopReason =
  | "completed"
  | "max_turns"
  | "budget_exceeded"
  | "aborted"
  | "error"
  // Additional structured reasons retained for diagnostics / soft grading.
  | "wall_clock"
  | "max_tool_calls"
  | "stuck_loop"
  | "token_budget"
  | "cost_budget";

export interface TokenUsageForBudget {
  inputTokens: number;
  outputTokens: number;
  /** Provider-reported prompt-cache hit tokens (optional). */
  cacheReadInputTokens?: number;
}

/**
 * Compute the KV-cache-aware effective token count used for run budgets.
 *
 * When `cacheReadInputTokens` is reported (> 0), cache hits count at
 * {@link KV_CACHE_HIT_COST_RATIO}. Otherwise fall back to raw input+output
 * so runs without cache telemetry still get a hard ceiling.
 */
export function computeEffectiveTokens(usage: TokenUsageForBudget): number {
  const input = Math.max(0, usage.inputTokens);
  const output = Math.max(0, usage.outputTokens);
  const cached = Math.max(0, usage.cacheReadInputTokens ?? 0);
  if (cached <= 0) {
    return input + output;
  }
  const clampedCached = Math.min(cached, input);
  const uncached = Math.max(0, input - clampedCached);
  return uncached + Math.round(clampedCached * KV_CACHE_HIT_COST_RATIO) + output;
}

export interface FinishRepairGraceState {
  /** Remaining grace turns (decremented each turn that would otherwise stop). */
  turnsRemaining: number;
  /** Extra effective-token headroom while grace is armed. */
  tokenAllowance: number;
  /** Why grace was armed (telemetry). */
  reason: "zero_diff_finish_gate" | "post_edit_verifier_repair" | null;
}

export function createFinishRepairGraceState(): FinishRepairGraceState {
  return {
    turnsRemaining: 0,
    tokenAllowance: 0,
    reason: null,
  };
}

/**
 * Arm (or re-arm) finish/repair grace so budget exhaustion cannot silently
 * bypass a zero-diff nudge or DiffVerifier repair.
 */
export function armFinishRepairGrace(
  state: FinishRepairGraceState,
  reason: NonNullable<FinishRepairGraceState["reason"]>,
  options?: {
    turns?: number;
    tokens?: number;
  },
): void {
  const turns = options?.turns ?? FINISH_REPAIR_GRACE_TURNS;
  const tokens = options?.tokens ?? FINISH_REPAIR_GRACE_TOKENS;
  state.turnsRemaining = Math.max(state.turnsRemaining, turns);
  state.tokenAllowance = Math.max(state.tokenAllowance, tokens);
  state.reason = reason;
}

export interface BudgetExhaustionDecision {
  /** True when the loop must stop with budget_exceeded. */
  exhausted: boolean;
  /** Effective tokens currently counted against the budget. */
  effectiveTokens: number;
  /** Ceiling after applying any active grace token allowance. */
  effectiveCeiling: number;
  /** True when this turn consumed a grace turn. */
  consumedGraceTurn: boolean;
}

/**
 * Decide whether the cumulative effective-token budget is exhausted.
 * When grace is armed, allow up to {@link FinishRepairGraceState.turnsRemaining}
 * extra turns past the ceiling (and extend the ceiling by tokenAllowance).
 */
export function evaluateTokenBudgetExhaustion(input: {
  usage: TokenUsageForBudget;
  maxTokens: number;
  grace: FinishRepairGraceState;
}): BudgetExhaustionDecision {
  const effectiveTokens = computeEffectiveTokens(input.usage);
  const graceActive = input.grace.turnsRemaining > 0;
  const effectiveCeiling =
    input.maxTokens + (graceActive ? input.grace.tokenAllowance : 0);

  if (effectiveTokens < effectiveCeiling) {
    return {
      exhausted: false,
      effectiveTokens,
      effectiveCeiling,
      consumedGraceTurn: false,
    };
  }

  // Past the (possibly grace-extended) ceiling.
  if (input.grace.turnsRemaining > 0) {
    input.grace.turnsRemaining -= 1;
    return {
      exhausted: false,
      effectiveTokens,
      effectiveCeiling,
      consumedGraceTurn: true,
    };
  }

  return {
    exhausted: true,
    effectiveTokens,
    effectiveCeiling,
    consumedGraceTurn: false,
  };
}

/**
 * Whether the loop should auto-arm finish/repair grace because stopping now
 * would silently skip a zero-diff nudge or pending DiffVerifier repair.
 */
export function shouldAutoArmFinishRepairGrace(input: {
  zeroDiffFinishGate: boolean;
  zeroDiffNudgesRemaining: boolean;
  workspaceMutated: boolean;
  postEditVerifierEnabled: boolean;
  postEditRepairsRemaining: boolean;
  postEditVerifierRan: boolean;
}): {
  arm: boolean;
  reason: NonNullable<FinishRepairGraceState["reason"]> | null;
} {
  if (
    input.zeroDiffFinishGate &&
    input.zeroDiffNudgesRemaining &&
    !input.workspaceMutated
  ) {
    return { arm: true, reason: "zero_diff_finish_gate" };
  }
  if (
    input.postEditVerifierEnabled &&
    input.postEditRepairsRemaining &&
    input.workspaceMutated &&
    !input.postEditVerifierRan
  ) {
    return { arm: true, reason: "post_edit_verifier_repair" };
  }
  if (
    input.postEditVerifierEnabled &&
    input.postEditRepairsRemaining &&
    input.workspaceMutated
  ) {
    // Verifier already ran but a repair injection is still possible on the
    // next clean-stop attempt — keep a grace window open.
    return { arm: true, reason: "post_edit_verifier_repair" };
  }
  return { arm: false, reason: null };
}

/**
 * Normalize engine stop reasons toward the V15-1 canonical set while keeping
 * diagnostic aliases (`wall_clock`, `stuck_loop`, …) intact for graders.
 */
export function normalizeAgentStopReason(
  reason: string,
): AgentStopReason | string {
  if (reason === "token_budget") return "budget_exceeded";
  if (reason === "failed") return "error";
  return reason;
}
