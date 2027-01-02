import { describe, expect, it } from "vitest";

import {
  DEFAULT_MODEL_PRICING,
  SpendLedger,
  computeUsageCost,
} from "../spend-ledger.js";

describe("SpendLedger", () => {
  it("computes USD/CNY with cached-input discount for DeepSeek", () => {
    const pricing = DEFAULT_MODEL_PRICING.find(
      (p) => p.modelId === "deepseek-chat",
    )!;
    const cost = computeUsageCost({
      pricing,
      inputTokens: 1_000_000,
      cachedInputTokens: 500_000,
      outputTokens: 0,
      usdToCny: 7.2,
    });
    // 500k uncached * 0.27 + 500k cached * 0.07 = 0.135 + 0.035 = 0.17
    expect(cost.costUsd).toBeCloseTo(0.17, 5);
    expect(cost.costWithoutCacheUsd).toBeCloseTo(0.27, 5);
    expect(cost.costCny).toBeCloseTo(0.17 * 7.2, 5);
  });

  it("tracks session + daily spend, cache savings %, and budget gates", () => {
    let now = Date.parse("2026-01-15T12:00:00.000Z");
    const ledger = new SpendLedger({
      usdToCny: 7,
      softLimitUsd: 0.01,
      hardLimitUsd: 0.05,
      dailySoftLimitUsd: 1,
      dailyHardLimitUsd: 2,
      now: () => now,
      pricing: [
        {
          modelId: "gpt-4o-mini",
          provider: "openai",
          inputPerMillionUsd: 0.15,
          outputPerMillionUsd: 0.6,
          cachedInputPerMillionUsd: 0.075,
        },
      ],
    });

    const a = ledger.recordUsage({
      sessionId: "s1",
      modelId: "gpt-4o-mini",
      inputTokens: 100_000,
      cachedInputTokens: 80_000,
      outputTokens: 10_000,
    });
    expect(a.dayKey).toBe("2026-01-15");
    expect(a.costUsd).toBeGreaterThan(0);
    expect(a.costCny).toBeCloseTo(a.costUsd * 7, 5);

    const session = ledger.sessionSpend("s1");
    expect(session.entries).toBe(1);
    expect(session.cacheSavingsPercent).toBeGreaterThan(0);
    expect(session.costUsd).toBeLessThan(session.costWithoutCacheUsd);

    const soft = ledger.checkBudget("s1");
    expect(soft.status).toBe("soft_warning");
    expect(soft.scope).toBe("session");

    // Push past hard session limit.
    ledger.recordUsage({
      sessionId: "s1",
      modelId: "gpt-4o-mini",
      inputTokens: 2_000_000,
      cachedInputTokens: 0,
      outputTokens: 500_000,
    });
    const hard = ledger.checkBudget("s1");
    expect(hard.status).toBe("hard_pause");
    expect(hard.scope).toBe("session");

    now = Date.parse("2026-01-16T01:00:00.000Z");
    ledger.recordUsage({
      sessionId: "s2",
      modelId: "gpt-4o-mini",
      inputTokens: 1_000,
      outputTokens: 1_000,
      atMs: now,
    });
    expect(ledger.dailySpend("2026-01-16").entries).toBe(1);
    expect(ledger.dailySpend("2026-01-15").entries).toBe(2);
  });

  it("resolves provider pricing by prefix and accepts updatePricing", () => {
    const ledger = new SpendLedger({ usdToCny: 7.2 });
    ledger.updatePricing([
      {
        modelId: "claude-sonnet-4",
        provider: "anthropic",
        inputPerMillionUsd: 3,
        outputPerMillionUsd: 15,
        cachedInputPerMillionUsd: 0.3,
      },
    ]);
    const resolved = ledger.resolvePricing("claude-sonnet-4-20250514");
    expect(resolved.provider).toBe("anthropic");
    expect(resolved.cachedInputPerMillionUsd).toBe(0.3);

    const entry = ledger.recordUsage({
      sessionId: "s",
      modelId: "claude-sonnet-4-20250514",
      inputTokens: 1_000_000,
      cachedInputTokens: 1_000_000,
      outputTokens: 0,
    });
    expect(entry.costUsd).toBeCloseTo(0.3, 5);
    expect(entry.provider).toBe("anthropic");
  });

  it("covers Grok / Anthropic / OpenAI cached discounts in the default table", () => {
    const ids = DEFAULT_MODEL_PRICING.map((p) => p.modelId);
    expect(ids).toEqual(
      expect.arrayContaining([
        "deepseek-chat",
        "gpt-4o",
        "claude-3-5-sonnet",
        "grok-3",
      ]),
    );
    for (const row of DEFAULT_MODEL_PRICING) {
      expect(row.cachedInputPerMillionUsd).toBeLessThan(row.inputPerMillionUsd);
    }
  });
});
