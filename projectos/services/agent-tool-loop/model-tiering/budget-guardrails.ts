/**
 * AG-12 Token / Cost Budget Guardrails.
 *
 * Soft-warning triggers compaction or a lower-cost model tier; hard-stop
 * ends the run with a clear stop reason.
 */

import type {
  BudgetGuardVerdict,
  ModelPhase,
  PhaseTokenCostAccount,
  RunCostBudgetConfig,
} from "./types.js";
import { MODEL_PHASES } from "./types.js";

export const DEFAULT_SOFT_TOKEN_RATIO = 0.7;
export const DEFAULT_SOFT_COST_RATIO = 0.7;

/** Conservative placeholder pricing (USD / 1M tokens) for offline accounting. */
export const DEFAULT_RUN_BUDGET_PRICING = {
  inputPerMillion: 3,
  outputPerMillion: 15,
  cacheReadPerMillion: 0.3,
} as const;

export function mergeRunCostBudget(
  partial?: RunCostBudgetConfig,
): RunCostBudgetConfig {
  return {
    softTokenRatio: DEFAULT_SOFT_TOKEN_RATIO,
    softCostRatio: DEFAULT_SOFT_COST_RATIO,
    pricing: { ...DEFAULT_RUN_BUDGET_PRICING },
    ...partial,
    ...(partial?.pricing
      ? {
          pricing: {
            ...DEFAULT_RUN_BUDGET_PRICING,
            ...partial.pricing,
          },
        }
      : {}),
  };
}

export function estimateUsageCostUsd(input: {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens?: number;
  pricing?: RunCostBudgetConfig["pricing"];
}): number {
  const pricing = {
    ...DEFAULT_RUN_BUDGET_PRICING,
    ...input.pricing,
  };
  const cacheRead = input.cacheReadInputTokens ?? 0;
  // Cache-read tokens are typically a subset of input; charge the discounted
  // rate for cache hits and full rate for the remainder.
  const billedInput = Math.max(0, input.inputTokens - cacheRead);
  const inputCost = (billedInput / 1_000_000) * pricing.inputPerMillion;
  const cacheCost =
    (cacheRead / 1_000_000) *
    (pricing.cacheReadPerMillion ?? pricing.inputPerMillion);
  const outputCost =
    (input.outputTokens / 1_000_000) * pricing.outputPerMillion;
  return roundUsd(inputCost + cacheCost + outputCost);
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export interface UsageDelta {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  phase: ModelPhase;
  estimatedCostUsd?: number;
}

/**
 * Stateful per-run token/cost accumulator with soft/hard guardrails.
 */
export class RunBudgetGuard {
  private readonly config: RunCostBudgetConfig;
  private inputTokens = 0;
  private outputTokens = 0;
  private cacheReadInputTokens = 0;
  private cacheCreationInputTokens = 0;
  private costUsd = 0;
  private softWarningEmitted = false;
  private readonly byPhase = new Map<ModelPhase, PhaseTokenCostAccount>();

  constructor(config?: RunCostBudgetConfig) {
    this.config = mergeRunCostBudget(config);
    for (const phase of MODEL_PHASES) {
      this.byPhase.set(phase, emptyPhaseAccount(phase));
    }
  }

  getConfig(): Readonly<RunCostBudgetConfig> {
    return this.config;
  }

  /** Record usage after a model turn; returns the latest verdict. */
  record(delta: UsageDelta): BudgetGuardVerdict {
    const cost =
      delta.estimatedCostUsd ??
      estimateUsageCostUsd({
        inputTokens: delta.inputTokens,
        outputTokens: delta.outputTokens,
        ...(delta.cacheReadInputTokens !== undefined
          ? { cacheReadInputTokens: delta.cacheReadInputTokens }
          : {}),
        pricing: this.config.pricing,
      });

    this.inputTokens += delta.inputTokens;
    this.outputTokens += delta.outputTokens;
    this.cacheReadInputTokens += delta.cacheReadInputTokens ?? 0;
    this.cacheCreationInputTokens += delta.cacheCreationInputTokens ?? 0;
    this.costUsd = roundUsd(this.costUsd + cost);

    const phaseAccount = this.byPhase.get(delta.phase) ?? emptyPhaseAccount(delta.phase);
    phaseAccount.turns += 1;
    phaseAccount.inputTokens += delta.inputTokens;
    phaseAccount.outputTokens += delta.outputTokens;
    phaseAccount.cacheReadInputTokens += delta.cacheReadInputTokens ?? 0;
    phaseAccount.cacheCreationInputTokens +=
      delta.cacheCreationInputTokens ?? 0;
    phaseAccount.estimatedCostUsd = roundUsd(
      phaseAccount.estimatedCostUsd + cost,
    );
    this.byPhase.set(delta.phase, phaseAccount);

    return this.evaluate();
  }

  /** Evaluate current totals without recording. */
  evaluate(): BudgetGuardVerdict {
    const tokensUsed = this.inputTokens + this.outputTokens;
    const costUsd = this.costUsd;

    if (
      this.config.maxTokens !== undefined &&
      tokensUsed >= this.config.maxTokens
    ) {
      return {
        level: "hard_stop",
        reason: `Exceeded hard token budget (${tokensUsed}/${this.config.maxTokens})`,
        tokensUsed,
        costUsd,
        stopReason: "token_budget",
      };
    }

    if (
      this.config.maxCostUsd !== undefined &&
      costUsd >= this.config.maxCostUsd
    ) {
      return {
        level: "hard_stop",
        reason: `Exceeded hard cost budget ($${costUsd}/$${this.config.maxCostUsd})`,
        tokensUsed,
        costUsd,
        stopReason: "cost_budget",
      };
    }

    const softToken =
      this.config.maxTokens !== undefined
        ? tokensUsed >=
          Math.floor(
            this.config.maxTokens *
              (this.config.softTokenRatio ?? DEFAULT_SOFT_TOKEN_RATIO),
          )
        : false;
    const softCost =
      this.config.maxCostUsd !== undefined
        ? costUsd >=
          this.config.maxCostUsd *
            (this.config.softCostRatio ?? DEFAULT_SOFT_COST_RATIO)
        : false;

    if (softToken || softCost) {
      return {
        level: "soft_warning",
        reason: softCost
          ? `Approaching cost budget ($${costUsd}/$${this.config.maxCostUsd})`
          : `Approaching token budget (${tokensUsed}/${this.config.maxTokens})`,
        tokensUsed,
        costUsd,
        softAction: softCost ? "lower_tier" : "compact",
      };
    }

    return {
      level: "ok",
      reason: "within_budget",
      tokensUsed,
      costUsd,
    };
  }

  /** Whether a soft warning has already been surfaced this run. */
  consumeSoftWarning(): boolean {
    if (this.softWarningEmitted) return false;
    const verdict = this.evaluate();
    if (verdict.level !== "soft_warning") return false;
    this.softWarningEmitted = true;
    return true;
  }

  totals(): {
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheCreationInputTokens: number;
    costUsd: number;
    tokensUsed: number;
  } {
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      cacheReadInputTokens: this.cacheReadInputTokens,
      cacheCreationInputTokens: this.cacheCreationInputTokens,
      costUsd: this.costUsd,
      tokensUsed: this.inputTokens + this.outputTokens,
    };
  }

  phaseAccounts(): PhaseTokenCostAccount[] {
    return MODEL_PHASES.map(
      (phase) => this.byPhase.get(phase) ?? emptyPhaseAccount(phase),
    );
  }
}

function emptyPhaseAccount(phase: ModelPhase): PhaseTokenCostAccount {
  return {
    phase,
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    estimatedCostUsd: 0,
  };
}
