/**
 * Milestone X12-D — SpendLedger
 *
 * Real-time USD & CNY cost calculator with an updatable model pricing table
 * (including cached-input discounts for DeepSeek / OpenAI / Anthropic / Grok).
 * Reports per-session & daily spend, cache savings %, and soft-warning /
 * hard-pause budget threshold checks.
 */

export type SpendProvider =
  | "deepseek"
  | "openai"
  | "anthropic"
  | "grok"
  | "other";

export interface ModelPricing {
  /** Canonical model id (case-insensitive match). */
  modelId: string;
  provider: SpendProvider;
  /** USD per 1M input tokens (uncached). */
  inputPerMillionUsd: number;
  /** USD per 1M output tokens. */
  outputPerMillionUsd: number;
  /** USD per 1M cached input tokens (prompt-cache hit). */
  cachedInputPerMillionUsd: number;
}

export interface SpendUsageInput {
  sessionId: string;
  modelId: string;
  inputTokens: number;
  /** Tokens served from provider prompt cache (subset of input). */
  cachedInputTokens?: number;
  outputTokens: number;
  /** Optional override timestamp (ms). */
  atMs?: number;
}

export interface SpendEntry {
  id: string;
  sessionId: string;
  modelId: string;
  provider: SpendProvider;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  timestampMs: number;
  /** Day key YYYY-MM-DD in UTC. */
  dayKey: string;
  costUsd: number;
  costCny: number;
  /** What uncached pricing would have charged for the same tokens. */
  costWithoutCacheUsd: number;
}

export interface SpendTotals {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number;
  costCny: number;
  costWithoutCacheUsd: number;
  /** Percentage saved vs fully-uncached pricing (0–100). */
  cacheSavingsPercent: number;
  entries: number;
}

export type BudgetGateStatus = "ok" | "soft_warning" | "hard_pause";

export interface BudgetGateResult {
  status: BudgetGateStatus;
  scope: "session" | "daily";
  spentUsd: number;
  softLimitUsd: number | null;
  hardLimitUsd: number | null;
  message: string;
}

export interface SpendLedgerOptions {
  /** USD→CNY FX rate used for reporting (default 7.2). */
  usdToCny?: number;
  pricing?: readonly ModelPricing[];
  softLimitUsd?: number;
  hardLimitUsd?: number;
  /** Soft/hard limits applied to daily totals (optional). */
  dailySoftLimitUsd?: number;
  dailyHardLimitUsd?: number;
  now?: () => number;
}

const DEFAULT_USD_TO_CNY = 7.2;

/** Built-in list — approximate public list prices; override via `updatePricing`. */
export const DEFAULT_MODEL_PRICING: readonly ModelPricing[] = [
  {
    modelId: "deepseek-chat",
    provider: "deepseek",
    inputPerMillionUsd: 0.27,
    outputPerMillionUsd: 1.1,
    cachedInputPerMillionUsd: 0.07,
  },
  {
    modelId: "deepseek-reasoner",
    provider: "deepseek",
    inputPerMillionUsd: 0.55,
    outputPerMillionUsd: 2.19,
    cachedInputPerMillionUsd: 0.14,
  },
  {
    modelId: "gpt-4o",
    provider: "openai",
    inputPerMillionUsd: 2.5,
    outputPerMillionUsd: 10,
    cachedInputPerMillionUsd: 1.25,
  },
  {
    modelId: "gpt-4o-mini",
    provider: "openai",
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0.6,
    cachedInputPerMillionUsd: 0.075,
  },
  {
    modelId: "o3-mini",
    provider: "openai",
    inputPerMillionUsd: 1.1,
    outputPerMillionUsd: 4.4,
    cachedInputPerMillionUsd: 0.55,
  },
  {
    modelId: "claude-sonnet-4",
    provider: "anthropic",
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cachedInputPerMillionUsd: 0.3,
  },
  {
    modelId: "claude-3-5-sonnet",
    provider: "anthropic",
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cachedInputPerMillionUsd: 0.3,
  },
  {
    modelId: "claude-3-5-haiku",
    provider: "anthropic",
    inputPerMillionUsd: 0.8,
    outputPerMillionUsd: 4,
    cachedInputPerMillionUsd: 0.08,
  },
  {
    modelId: "grok-2",
    provider: "grok",
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 10,
    cachedInputPerMillionUsd: 0.5,
  },
  {
    modelId: "grok-3",
    provider: "grok",
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cachedInputPerMillionUsd: 0.75,
  },
];

const FALLBACK_PRICING: ModelPricing = {
  modelId: "*",
  provider: "other",
  inputPerMillionUsd: 3,
  outputPerMillionUsd: 15,
  cachedInputPerMillionUsd: 0.3,
};

function utcDayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function normalizeModelId(modelId: string): string {
  return modelId.trim().toLowerCase();
}

function clampNonNeg(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

function roundMoney(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function emptyTotals(): SpendTotals {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    costCny: 0,
    costWithoutCacheUsd: 0,
    cacheSavingsPercent: 0,
    entries: 0,
  };
}

function finalizeTotals(partial: Omit<SpendTotals, "cacheSavingsPercent">): SpendTotals {
  const saved = partial.costWithoutCacheUsd - partial.costUsd;
  const cacheSavingsPercent =
    partial.costWithoutCacheUsd > 0
      ? roundMoney((saved / partial.costWithoutCacheUsd) * 100)
      : 0;
  return {
    ...partial,
    costUsd: roundMoney(partial.costUsd),
    costCny: roundMoney(partial.costCny),
    costWithoutCacheUsd: roundMoney(partial.costWithoutCacheUsd),
    cacheSavingsPercent,
  };
}

export function computeUsageCost(input: {
  pricing: ModelPricing;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  usdToCny: number;
}): {
  costUsd: number;
  costCny: number;
  costWithoutCacheUsd: number;
} {
  const inputTokens = clampNonNeg(input.inputTokens);
  const cached = Math.min(clampNonNeg(input.cachedInputTokens), inputTokens);
  const uncached = inputTokens - cached;
  const outputTokens = clampNonNeg(input.outputTokens);
  const p = input.pricing;
  const costUsd =
    (uncached * p.inputPerMillionUsd +
      cached * p.cachedInputPerMillionUsd +
      outputTokens * p.outputPerMillionUsd) /
    1_000_000;
  const costWithoutCacheUsd =
    (inputTokens * p.inputPerMillionUsd +
      outputTokens * p.outputPerMillionUsd) /
    1_000_000;
  return {
    costUsd: roundMoney(costUsd),
    costCny: roundMoney(costUsd * input.usdToCny),
    costWithoutCacheUsd: roundMoney(costWithoutCacheUsd),
  };
}

export class SpendLedger {
  private usdToCny: number;
  private pricingById = new Map<string, ModelPricing>();
  private entries: SpendEntry[] = [];
  private softLimitUsd: number | null;
  private hardLimitUsd: number | null;
  private dailySoftLimitUsd: number | null;
  private dailyHardLimitUsd: number | null;
  private readonly now: () => number;
  private seq = 0;

  constructor(options: SpendLedgerOptions = {}) {
    this.usdToCny = options.usdToCny ?? DEFAULT_USD_TO_CNY;
    this.softLimitUsd =
      typeof options.softLimitUsd === "number" ? options.softLimitUsd : null;
    this.hardLimitUsd =
      typeof options.hardLimitUsd === "number" ? options.hardLimitUsd : null;
    this.dailySoftLimitUsd =
      typeof options.dailySoftLimitUsd === "number"
        ? options.dailySoftLimitUsd
        : null;
    this.dailyHardLimitUsd =
      typeof options.dailyHardLimitUsd === "number"
        ? options.dailyHardLimitUsd
        : null;
    this.now = options.now ?? Date.now;
    this.updatePricing(options.pricing ?? DEFAULT_MODEL_PRICING);
  }

  /** Replace or merge pricing rows (case-insensitive model id). */
  updatePricing(pricing: readonly ModelPricing[]): void {
    for (const row of pricing) {
      this.pricingById.set(normalizeModelId(row.modelId), {
        modelId: row.modelId,
        provider: row.provider,
        inputPerMillionUsd: row.inputPerMillionUsd,
        outputPerMillionUsd: row.outputPerMillionUsd,
        cachedInputPerMillionUsd: row.cachedInputPerMillionUsd,
      });
    }
  }

  setFxRate(usdToCny: number): void {
    if (!Number.isFinite(usdToCny) || usdToCny <= 0) {
      throw new Error("usdToCny must be a positive finite number");
    }
    this.usdToCny = usdToCny;
  }

  setBudgetLimits(input: {
    softLimitUsd?: number | null;
    hardLimitUsd?: number | null;
    dailySoftLimitUsd?: number | null;
    dailyHardLimitUsd?: number | null;
  }): void {
    if (input.softLimitUsd !== undefined) this.softLimitUsd = input.softLimitUsd;
    if (input.hardLimitUsd !== undefined) this.hardLimitUsd = input.hardLimitUsd;
    if (input.dailySoftLimitUsd !== undefined) {
      this.dailySoftLimitUsd = input.dailySoftLimitUsd;
    }
    if (input.dailyHardLimitUsd !== undefined) {
      this.dailyHardLimitUsd = input.dailyHardLimitUsd;
    }
  }

  resolvePricing(modelId: string): ModelPricing {
    const key = normalizeModelId(modelId);
    const exact = this.pricingById.get(key);
    if (exact) return exact;
    // Prefix match: "claude-sonnet-4-20250514" → "claude-sonnet-4"
    let best: ModelPricing | undefined;
    let bestLen = 0;
    for (const [id, row] of this.pricingById) {
      if (key.startsWith(id) && id.length > bestLen) {
        best = row;
        bestLen = id.length;
      }
    }
    return best ?? { ...FALLBACK_PRICING, modelId };
  }

  recordUsage(input: SpendUsageInput): SpendEntry {
    const pricing = this.resolvePricing(input.modelId);
    const inputTokens = clampNonNeg(input.inputTokens);
    const cachedInputTokens = Math.min(
      clampNonNeg(input.cachedInputTokens ?? 0),
      inputTokens,
    );
    const outputTokens = clampNonNeg(input.outputTokens);
    const timestampMs = input.atMs ?? this.now();
    const costs = computeUsageCost({
      pricing,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      usdToCny: this.usdToCny,
    });
    this.seq += 1;
    const entry: SpendEntry = {
      id: `spend_${this.seq}`,
      sessionId: input.sessionId,
      modelId: input.modelId,
      provider: pricing.provider,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      timestampMs,
      dayKey: utcDayKey(timestampMs),
      costUsd: costs.costUsd,
      costCny: costs.costCny,
      costWithoutCacheUsd: costs.costWithoutCacheUsd,
    };
    this.entries.push(entry);
    return entry;
  }

  listEntries(): readonly SpendEntry[] {
    return this.entries;
  }

  sessionSpend(sessionId: string): SpendTotals {
    return this.aggregate(this.entries.filter((e) => e.sessionId === sessionId));
  }

  dailySpend(dayKey?: string): SpendTotals {
    const key = dayKey ?? utcDayKey(this.now());
    return this.aggregate(this.entries.filter((e) => e.dayKey === key));
  }

  /**
   * Evaluate soft-warning / hard-pause gates for the given session and the
   * current UTC day. Hard pause wins over soft warning; session and daily
   * limits are both considered (worst status returned, preferring hard).
   */
  checkBudget(sessionId: string): BudgetGateResult {
    const session = this.sessionSpend(sessionId);
    const daily = this.dailySpend();

    const sessionGate = this.evaluateScope(
      "session",
      session.costUsd,
      this.softLimitUsd,
      this.hardLimitUsd,
    );
    const dailyGate = this.evaluateScope(
      "daily",
      daily.costUsd,
      this.dailySoftLimitUsd,
      this.dailyHardLimitUsd,
    );

    if (sessionGate.status === "hard_pause") return sessionGate;
    if (dailyGate.status === "hard_pause") return dailyGate;
    if (sessionGate.status === "soft_warning") return sessionGate;
    if (dailyGate.status === "soft_warning") return dailyGate;
    return sessionGate;
  }

  private evaluateScope(
    scope: "session" | "daily",
    spentUsd: number,
    soft: number | null,
    hard: number | null,
  ): BudgetGateResult {
    if (hard !== null && spentUsd >= hard) {
      return {
        status: "hard_pause",
        scope,
        spentUsd,
        softLimitUsd: soft,
        hardLimitUsd: hard,
        message: `${scope} spend $${spentUsd.toFixed(4)} reached hard limit $${hard.toFixed(4)}`,
      };
    }
    if (soft !== null && spentUsd >= soft) {
      return {
        status: "soft_warning",
        scope,
        spentUsd,
        softLimitUsd: soft,
        hardLimitUsd: hard,
        message: `${scope} spend $${spentUsd.toFixed(4)} crossed soft limit $${soft.toFixed(4)}`,
      };
    }
    return {
      status: "ok",
      scope,
      spentUsd,
      softLimitUsd: soft,
      hardLimitUsd: hard,
      message: `${scope} spend within budget`,
    };
  }

  private aggregate(entries: readonly SpendEntry[]): SpendTotals {
    if (entries.length === 0) return emptyTotals();
    let inputTokens = 0;
    let cachedInputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;
    let costCny = 0;
    let costWithoutCacheUsd = 0;
    for (const e of entries) {
      inputTokens += e.inputTokens;
      cachedInputTokens += e.cachedInputTokens;
      outputTokens += e.outputTokens;
      costUsd += e.costUsd;
      costCny += e.costCny;
      costWithoutCacheUsd += e.costWithoutCacheUsd;
    }
    return finalizeTotals({
      inputTokens,
      cachedInputTokens,
      outputTokens,
      costUsd,
      costCny,
      costWithoutCacheUsd,
      entries: entries.length,
    });
  }
}
