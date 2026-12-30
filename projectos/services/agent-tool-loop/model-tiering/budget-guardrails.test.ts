import { describe, expect, it } from "vitest";

import {
  RunBudgetGuard,
  estimateUsageCostUsd,
  mergeRunCostBudget,
} from "./budget-guardrails.js";

describe("RunBudgetGuard", () => {
  it("merges soft ratios and default pricing", () => {
    const merged = mergeRunCostBudget({ maxTokens: 1_000 });
    expect(merged.softTokenRatio).toBe(0.7);
    expect(merged.pricing?.inputPerMillion).toBeGreaterThan(0);
  });

  it("estimates cost with discounted cache-read tokens", () => {
    const full = estimateUsageCostUsd({
      inputTokens: 1_000_000,
      outputTokens: 0,
      pricing: {
        inputPerMillion: 3,
        outputPerMillion: 15,
        cacheReadPerMillion: 0.3,
      },
    });
    expect(full).toBe(3);

    const cached = estimateUsageCostUsd({
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadInputTokens: 1_000_000,
      pricing: {
        inputPerMillion: 3,
        outputPerMillion: 15,
        cacheReadPerMillion: 0.3,
      },
    });
    expect(cached).toBe(0.3);
  });

  it("emits soft warning then hard stop on token budget", () => {
    const guard = new RunBudgetGuard({
      maxTokens: 100,
      softTokenRatio: 0.7,
      pricing: { inputPerMillion: 0, outputPerMillion: 0 },
    });

    expect(guard.evaluate().level).toBe("ok");

    const soft = guard.record({
      phase: "coder",
      inputTokens: 70,
      outputTokens: 0,
    });
    expect(soft.level).toBe("soft_warning");
    expect(soft.softAction).toBe("compact");
    expect(guard.consumeSoftWarning()).toBe(true);
    expect(guard.consumeSoftWarning()).toBe(false);

    const hard = guard.record({
      phase: "coder",
      inputTokens: 40,
      outputTokens: 0,
    });
    expect(hard.level).toBe("hard_stop");
    expect(hard.stopReason).toBe("token_budget");
  });

  it("soft-warns with lower_tier on cost budget, then hard-stops", () => {
    const guard = new RunBudgetGuard({
      maxCostUsd: 10,
      softCostRatio: 0.5,
      pricing: {
        inputPerMillion: 1_000_000, // $1 / token
        outputPerMillion: 0,
      },
    });
    const soft = guard.record({
      phase: "planner",
      inputTokens: 5,
      outputTokens: 0,
    });
    expect(soft.level).toBe("soft_warning");
    expect(soft.softAction).toBe("lower_tier");
    expect(soft.costUsd).toBe(5);

    const hard = guard.record({
      phase: "coder",
      inputTokens: 5,
      outputTokens: 0,
    });
    expect(hard.level).toBe("hard_stop");
    expect(hard.stopReason).toBe("cost_budget");
  });

  it("accounts tokens and cost per phase", () => {
    const guard = new RunBudgetGuard({
      pricing: {
        inputPerMillion: 1_000_000,
        outputPerMillion: 2_000_000,
      },
    });
    guard.record({ phase: "planner", inputTokens: 2, outputTokens: 1 });
    guard.record({ phase: "coder", inputTokens: 3, outputTokens: 0 });
    guard.record({ phase: "coder", inputTokens: 1, outputTokens: 1 });

    const accounts = guard.phaseAccounts();
    const planner = accounts.find((a) => a.phase === "planner");
    const coder = accounts.find((a) => a.phase === "coder");
    expect(planner?.turns).toBe(1);
    expect(planner?.inputTokens).toBe(2);
    expect(planner?.outputTokens).toBe(1);
    expect(coder?.turns).toBe(2);
    expect(coder?.inputTokens).toBe(4);
    expect(coder?.outputTokens).toBe(1);

    const totals = guard.totals();
    expect(totals.tokensUsed).toBe(8);
    expect(totals.costUsd).toBeGreaterThan(0);
  });
});
