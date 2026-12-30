import { describe, expect, it } from "vitest";

import {
  budgetsForBatch,
  partitionChildBudget,
  remainingParentBudget,
} from "./budget.js";

describe("delegation budget partitioning", () => {
  it("computes remaining parent budget after spent turns/tools", () => {
    const remaining = remainingParentBudget(
      { maxTurns: 10, maxToolCalls: 40, maxWallClockMs: 60_000, maxTokens: 8_000 },
      { turns: 3, toolCalls: 10, wallClockMs: 5_000 },
    );
    expect(remaining.maxTurns).toBe(7);
    expect(remaining.maxToolCalls).toBe(30);
    expect(remaining.maxWallClockMs).toBe(55_000);
    expect(remaining.maxTokens).toBe(8_000);
  });

  it("partitions equally across children and clamps overrides tighter only", () => {
    const share = partitionChildBudget(
      { maxTurns: 9, maxToolCalls: 30, maxWallClockMs: 30_000, maxTokens: 900 },
      3,
      { maxTurns: 2, maxTokens: 100 },
    );
    expect(share.maxTurns).toBe(2); // override tighter than share(3)
    expect(share.maxToolCalls).toBe(10);
    expect(share.maxWallClockMs).toBe(10_000);
    expect(share.maxTokens).toBe(100);
  });

  it("builds per-task budgets for a batch", () => {
    const map = budgetsForBatch(
      { maxTurns: 8, maxToolCalls: 20, maxWallClockMs: 40_000 },
      [
        { id: "a", prompt: "x", mode: "research" },
        { id: "b", prompt: "y", mode: "coding", ownedPaths: ["src"], budget: { maxTurns: 1 } },
      ],
    );
    expect(map.get("a")?.maxTurns).toBe(4);
    expect(map.get("b")?.maxTurns).toBe(1);
    expect(map.get("a")?.maxToolCalls).toBe(10);
  });
});
