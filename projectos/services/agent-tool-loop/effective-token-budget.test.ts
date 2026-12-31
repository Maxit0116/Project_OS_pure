/**
 * Path C V15-1 — KV-cache-aware effective token budget + finish/repair grace.
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import { runAgentToolLoop } from "./loop-engine.js";
import type {
  AgentToolCallRequest,
  AgentToolLoopModel,
} from "./types.js";
import {
  FINISH_REPAIR_GRACE_TURNS,
  KV_CACHE_HIT_COST_RATIO,
  armFinishRepairGrace,
  computeEffectiveTokens,
  createFinishRepairGraceState,
  evaluateTokenBudgetExhaustion,
  normalizeAgentStopReason,
  shouldAutoArmFinishRepairGrace,
} from "./effective-token-budget.js";
import { TrajectoryRecorder } from "./trajectory.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-v15-budget-"));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/a.ts"), "export const n = 1;\n", "utf8");
  disposers.push(() => {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src"],
  };
}

class ScriptedModel implements AgentToolLoopModel {
  private i = 0;
  constructor(
    private readonly turns: Array<{
      output: string;
      toolCalls?: AgentToolCallRequest[];
      usage?: {
        inputTokens: number;
        outputTokens: number;
        cacheReadInputTokens?: number;
      };
      finishReason?: string;
    }>,
  ) {}

  async completeTurn() {
    const turn = this.turns[Math.min(this.i, this.turns.length - 1)]!;
    this.i += 1;
    return {
      output: turn.output,
      ...(turn.toolCalls ? { toolCalls: turn.toolCalls } : {}),
      ...(turn.usage ? { usage: turn.usage } : {}),
      finishReason: turn.finishReason ?? (turn.toolCalls ? "tool_calls" : "stop"),
    };
  }
}

describe("computeEffectiveTokens (V15-1)", () => {
  it("weights KV-cache hits at 10% when cache telemetry is present", () => {
    // V14 smoking gun: ~150k raw with 86% cache hits ≈ 21k uncached.
    const inputTokens = 150_000;
    const cachedInputTokens = Math.round(inputTokens * 0.86);
    const outputTokens = 2_000;
    const effective = computeEffectiveTokens({
      inputTokens,
      outputTokens,
      cacheReadInputTokens: cachedInputTokens,
    });
    const uncached = inputTokens - cachedInputTokens;
    const expected =
      uncached +
      Math.round(cachedInputTokens * KV_CACHE_HIT_COST_RATIO) +
      outputTokens;
    expect(effective).toBe(expected);
    // Effective stays far below the 150k ceiling that wrongly killed V14.
    expect(effective).toBeLessThan(40_000);
    expect(effective).toBeLessThan(150_000);
  });

  it("falls back to raw input+output when cache telemetry is absent", () => {
    expect(
      computeEffectiveTokens({ inputTokens: 80_000, outputTokens: 5_000 }),
    ).toBe(85_000);
    expect(
      computeEffectiveTokens({
        inputTokens: 80_000,
        outputTokens: 5_000,
        cacheReadInputTokens: 0,
      }),
    ).toBe(85_000);
  });

  it("clamps cached tokens that exceed inputTokens", () => {
    expect(
      computeEffectiveTokens({
        inputTokens: 100,
        outputTokens: 10,
        cacheReadInputTokens: 500,
      }),
    ).toBe(10 + Math.round(100 * 0.1));
  });
});

describe("evaluateTokenBudgetExhaustion + grace (V15-1)", () => {
  it("does not exhaust when effective tokens stay under the ceiling", () => {
    const grace = createFinishRepairGraceState();
    const decision = evaluateTokenBudgetExhaustion({
      usage: {
        inputTokens: 150_000,
        outputTokens: 1_000,
        cacheReadInputTokens: 129_000, // 86%
      },
      maxTokens: 150_000,
      grace,
    });
    expect(decision.exhausted).toBe(false);
    expect(decision.effectiveTokens).toBeLessThan(40_000);
  });

  it("exhausts with stop-worthy decision when raw+no-cache exceeds ceiling", () => {
    const grace = createFinishRepairGraceState();
    const decision = evaluateTokenBudgetExhaustion({
      usage: { inputTokens: 140_000, outputTokens: 20_000 },
      maxTokens: 150_000,
      grace,
    });
    expect(decision.exhausted).toBe(true);
    expect(decision.effectiveTokens).toBe(160_000);
  });

  it("finish/repair grace allows turns past the effective ceiling", () => {
    const grace = createFinishRepairGraceState();
    armFinishRepairGrace(grace, "zero_diff_finish_gate");
    expect(grace.turnsRemaining).toBe(FINISH_REPAIR_GRACE_TURNS);

    const usage = {
      inputTokens: 200_000,
      outputTokens: 5_000,
      // No cache → raw 205k >> 150k, but grace tokenAllowance extends ceiling.
      cacheReadInputTokens: undefined as number | undefined,
    };

    const first = evaluateTokenBudgetExhaustion({
      usage: {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      },
      maxTokens: 150_000,
      grace,
    });
    // Past ceiling+allowance? 205k vs 150k+24k=174k → still over, so consumes grace turn.
    expect(first.exhausted).toBe(false);
    expect(first.consumedGraceTurn).toBe(true);
    expect(grace.turnsRemaining).toBe(FINISH_REPAIR_GRACE_TURNS - 1);

    // Consume remaining grace turns.
    while (grace.turnsRemaining > 0) {
      const d = evaluateTokenBudgetExhaustion({
        usage: {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        },
        maxTokens: 150_000,
        grace,
      });
      expect(d.exhausted).toBe(false);
      expect(d.consumedGraceTurn).toBe(true);
    }

    const final = evaluateTokenBudgetExhaustion({
      usage: {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      },
      maxTokens: 150_000,
      grace,
    });
    expect(final.exhausted).toBe(true);
  });

  it("shouldAutoArmFinishRepairGrace for zero-diff and verifier repair", () => {
    expect(
      shouldAutoArmFinishRepairGrace({
        zeroDiffFinishGate: true,
        zeroDiffNudgesRemaining: true,
        workspaceMutated: false,
        postEditVerifierEnabled: false,
        postEditRepairsRemaining: false,
        postEditVerifierRan: false,
      }),
    ).toEqual({ arm: true, reason: "zero_diff_finish_gate" });

    expect(
      shouldAutoArmFinishRepairGrace({
        zeroDiffFinishGate: false,
        zeroDiffNudgesRemaining: false,
        workspaceMutated: true,
        postEditVerifierEnabled: true,
        postEditRepairsRemaining: true,
        postEditVerifierRan: false,
      }),
    ).toEqual({ arm: true, reason: "post_edit_verifier_repair" });

    expect(
      shouldAutoArmFinishRepairGrace({
        zeroDiffFinishGate: false,
        zeroDiffNudgesRemaining: false,
        workspaceMutated: false,
        postEditVerifierEnabled: false,
        postEditRepairsRemaining: false,
        postEditVerifierRan: false,
      }).arm,
    ).toBe(false);
  });

  it("normalizeAgentStopReason maps token_budget → budget_exceeded", () => {
    expect(normalizeAgentStopReason("token_budget")).toBe("budget_exceeded");
    expect(normalizeAgentStopReason("failed")).toBe("error");
    expect(normalizeAgentStopReason("completed")).toBe("completed");
    expect(normalizeAgentStopReason("max_turns")).toBe("max_turns");
    expect(normalizeAgentStopReason("aborted")).toBe("aborted");
  });
});

describe("TrajectoryRecorder.effectiveTokens", () => {
  it("exposes KV-aware effective tokens for budget checks", () => {
    const traj = new TrajectoryRecorder();
    traj.addUsage({
      inputTokens: 100_000,
      outputTokens: 1_000,
      cacheReadInputTokens: 90_000,
    });
    expect(traj.totalTokens()).toBe(101_000);
    expect(traj.effectiveTokens()).toBe(
      10_000 + Math.round(90_000 * 0.1) + 1_000,
    );
  });
});

describe("AgentToolLoop KV-aware budget integration (V15-1)", () => {
  it("86% cache-hit multi-turn run does NOT trigger premature budget_exceeded", async () => {
    const root = tempWorkspace();
    // Each turn reports ~40k input with 86% cache hits → effective ~6.6k/turn.
    // Raw cumulative after 4 turns ≈ 164k (>150k), effective ≈ 26k (<150k).
    const model = new ScriptedModel([
      {
        output: "t1",
        toolCalls: [
          { id: "c1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: {
          inputTokens: 40_000,
          outputTokens: 500,
          cacheReadInputTokens: 34_400,
        },
      },
      {
        output: "t2",
        toolCalls: [
          { id: "c2", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: {
          inputTokens: 42_000,
          outputTokens: 500,
          cacheReadInputTokens: 36_120,
        },
      },
      {
        output: "t3",
        toolCalls: [
          { id: "c3", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: {
          inputTokens: 44_000,
          outputTokens: 500,
          cacheReadInputTokens: 37_840,
        },
      },
      {
        output: "done — fixed",
        finishReason: "stop",
        usage: {
          inputTokens: 46_000,
          outputTokens: 800,
          cacheReadInputTokens: 39_560,
        },
      },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_kv",
      runId: "run_kv_cache",
      userPrompt: "fix src/a.ts",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 8, maxTokens: 150_000 },
      zeroDiffFinishGate: false,
      postEditVerifier: false,
      contextCompactor: false,
      codingDiscipline: false,
    });

    expect(result.usage.inputTokens).toBeGreaterThan(150_000);
    expect(result.stopReason).toBe("completed");
    expect(result.status).toBe("completed");
    expect(result.stopReason).not.toBe("budget_exceeded");
    expect(result.stopReason).not.toBe("token_budget");
  });

  it("records stopReason budget_exceeded when effective tokens truly exceed ceiling", async () => {
    const root = tempWorkspace();
    const model = new ScriptedModel([
      {
        output: "burn",
        toolCalls: [
          { id: "c1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: { inputTokens: 8_000, outputTokens: 100 },
      },
      {
        output: "burn2",
        toolCalls: [
          { id: "c2", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: { inputTokens: 8_000, outputTokens: 100 },
      },
      {
        output: "never reached",
        finishReason: "stop",
        usage: { inputTokens: 1_000, outputTokens: 10 },
      },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_budget",
      runId: "run_budget_exceeded",
      userPrompt: "burn tokens",
      model,
      policy: policyForSrc(),
      // Tiny ceiling; no cache telemetry → raw accounting.
      budget: { maxTurns: 10, maxTokens: 10_000 },
      zeroDiffFinishGate: false,
      postEditVerifier: false,
      contextCompactor: false,
      codingDiscipline: false,
    });

    expect(result.status).toBe("budget_exhausted");
    expect(result.stopReason).toBe("budget_exceeded");
  });

  it("finish/repair grace lets zeroDiffFinishGate run near budget", async () => {
    const root = tempWorkspace();
    let calls = 0;
    const model: AgentToolLoopModel = {
      async completeTurn() {
        calls += 1;
        if (calls === 1) {
          // First turn: explore-only final answer (zero edits) near ceiling.
          return {
            output: "I looked around; seems fine.",
            finishReason: "stop",
            usage: {
              inputTokens: 9_500,
              outputTokens: 200,
            },
          };
        }
        if (calls === 2) {
          // Post-nudge turn: apply the edit (may need grace if over ceiling).
          return {
            output: "editing",
            toolCalls: [
              {
                id: "e1",
                name: "edit_file",
                arguments: {
                  path: "src/a.ts",
                  old_string: "export const n = 1;",
                  new_string: "export const n = 2;",
                },
              },
            ],
            usage: { inputTokens: 12_000, outputTokens: 100 },
          };
        }
        return {
          output: "done",
          finishReason: "stop",
          usage: { inputTokens: 12_500, outputTokens: 50 },
        };
      },
    };

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_grace",
      runId: "run_zero_diff_grace",
      userPrompt: "change n to 2",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 6, maxTokens: 10_000 },
      zeroDiffFinishGate: true,
      postEditVerifier: false,
      contextCompactor: false,
      codingDiscipline: false,
    });

    expect(result.zeroDiffNudgesTriggered).toBe(1);
    // Grace must have allowed at least one turn after the nudge.
    expect(calls).toBeGreaterThanOrEqual(2);
    // Must not have died with budget_exceeded before the nudge could fire.
    expect(result.events.some((e) => e.kind === "zero_diff_finish_gate")).toBe(
      true,
    );
  });
});
