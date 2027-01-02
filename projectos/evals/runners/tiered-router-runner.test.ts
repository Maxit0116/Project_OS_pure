/**
 * Path C V23 — `--runner tiered-router` isolation + concurrency tests (offline).
 */
import { describe, expect, it } from "vitest";

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../../services/agent-tool-loop/types.js";
import {
  createRouteSignalState,
  routeContextFromSignals,
} from "../../services/harness/model-router.js";
import {
  EVAL_RUNNER_ALIASES,
  canonicalRunnerId,
  createEvalRunnerByAlias,
  normalizeRunnerAlias,
} from "./resolve-runner.js";
import {
  createIsolatedTieredRouterTask,
  createTieredRouterEvalRunner,
  resolveTieredRouterModels,
  TIERED_ROUTER_RUNNER_ID,
} from "./tiered-router-runner.js";
import type { EvalTaskContext } from "../types.js";

function mockModel(
  label: string,
  impl?: (req: AgentModelTurnRequest) => Promise<AgentModelTurnResponse>,
): AgentToolLoopModel & { calls: AgentModelTurnRequest[] } {
  const calls: AgentModelTurnRequest[] = [];
  return {
    calls,
    async completeTurn(request) {
      calls.push(request);
      if (impl) return impl(request);
      return {
        output: `${label}:ok`,
        finishReason: "stop",
        usage: { inputTokens: 3, outputTokens: 1 },
      };
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function taskCtx(
  id: string,
  grading: Record<string, unknown> = {},
): EvalTaskContext {
  return {
    task: {
      id,
      name: id,
      category: "bugfix",
      suites: ["core"],
      prompt: `fix ${id}`,
      grading,
    },
    workspaceDir: "/tmp",
    attempt: 1,
  } as EvalTaskContext;
}

describe("tiered-router runner alias", () => {
  it("registers --runner tiered-router alongside grok-build and deepseek", () => {
    expect(EVAL_RUNNER_ALIASES).toContain("tiered-router");
    expect(EVAL_RUNNER_ALIASES).toContain("grok-build");
    expect(EVAL_RUNNER_ALIASES).toContain("deepseek");
    expect(normalizeRunnerAlias("tiered-router")).toBe("tiered-router");
    expect(canonicalRunnerId("tiered-router")).toBe("tiered-router");
  });

  it("createEvalRunnerByAlias builds a tiered-router id", () => {
    const runner = createEvalRunnerByAlias("tiered-router", {
      tieredRouter: { modelOverride: mockModel("fast") },
    });
    expect(runner.id).toBe(TIERED_ROUTER_RUNNER_ID);
  });
});

describe("resolveTieredRouterModels", () => {
  it("reports missing fast-tier key without leaking secrets", () => {
    const prev = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const resolved = resolveTieredRouterModels({});
      expect("missingKey" in resolved).toBe(true);
      if ("missingKey" in resolved) {
        expect(resolved.missingKey).toMatch(/DEEPSEEK_API_KEY/i);
        expect(resolved.missingKey).not.toMatch(/sk-|Bearer /i);
      }
    } finally {
      if (prev !== undefined) process.env.DEEPSEEK_API_KEY = prev;
    }
  });

  it("single-provider fallback when flagship unset (injected fast model)", () => {
    const resolved = resolveTieredRouterModels({
      modelOverride: mockModel("fast"),
    });
    expect("missingKey" in resolved).toBe(false);
    if ("missingKey" in resolved) return;
    expect(resolved.flagshipConfigured).toBe(false);
    expect(resolved.router.isFlagshipAvailable()).toBe(false);
  });

  it("marks flagship configured when flagshipModelOverride is provided", () => {
    const resolved = resolveTieredRouterModels({
      modelOverride: mockModel("fast"),
      flagshipModelOverride: mockModel("flagship"),
    });
    expect("missingKey" in resolved).toBe(false);
    if ("missingKey" in resolved) return;
    expect(resolved.flagshipConfigured).toBe(true);
  });
});

describe("V23 routeContextFromSignals — zero grader metadata", () => {
  it("never escalates from empty signals (clean task stays fast)", () => {
    const signals = createRouteSignalState();
    const ctx = routeContextFromSignals(signals);
    expect(ctx.deadEndBreakerTriggers).toBe(0);
    expect(ctx.specVerifierCatch).toBeUndefined();
    expect(ctx.highComplexityMultifile).toBeUndefined();
  });

  it("sets multifile only from runtime touched files + errors (not grader)", () => {
    const signals = createRouteSignalState();
    signals.touchedSourceFiles.add("a.ts");
    signals.touchedSourceFiles.add("b.ts");
    signals.touchedSourceFiles.add("c.ts");
    // Clean multi-file: no escalation eligibility.
    expect(routeContextFromSignals(signals).highComplexityMultifile).toBeUndefined();
    signals.errorsOrRetries = 1;
    expect(routeContextFromSignals(signals).highComplexityMultifile).toBe(3);
  });

  it("escalates context on deadEndBreakerTriggers", () => {
    const signals = createRouteSignalState();
    signals.deadEndBreakerTriggers = 2;
    const ctx = routeContextFromSignals(signals);
    expect(ctx.deadEndBreakerTriggers).toBe(2);
  });
});

describe("createIsolatedTieredRouterTask — per-task isolation", () => {
  it("creates distinct routers and signal bags", () => {
    const a = createIsolatedTieredRouterTask({
      modelOverride: mockModel("fast-a"),
      flagshipModelOverride: mockModel("flag-a"),
    });
    const b = createIsolatedTieredRouterTask({
      modelOverride: mockModel("fast-b"),
      flagshipModelOverride: mockModel("flag-b"),
    });
    expect("missingKey" in a).toBe(false);
    expect("missingKey" in b).toBe(false);
    if ("missingKey" in a || "missingKey" in b) return;
    expect(a.router).not.toBe(b.router);
    expect(a.signals).not.toBe(b.signals);
    a.signals.deadEndBreakerTriggers = 9;
    expect(b.signals.deadEndBreakerTriggers).toBe(0);
  });
});

describe("createTieredRouterEvalRunner", () => {
  it("skips gracefully when DEEPSEEK_API_KEY is unset", async () => {
    const prev = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const runner = createTieredRouterEvalRunner({});
      const trace = await runner.runTask(taskCtx("noop"));
      expect(trace.error).toMatch(/DEEPSEEK_API_KEY/i);
      expect(trace.notes).toMatch(/tiered-router skipped/i);
    } finally {
      if (prev !== undefined) process.env.DEEPSEEK_API_KEY = prev;
    }
  });

  it("V23 concurrency: parallel tasks never cross-talk on tierUsage", async () => {
    // Task A: 3 fast turns. Task B: 5 fast turns. Overlapping in time.
    const makeCountingModel = (turns: number): AgentToolLoopModel => {
      let remaining = turns;
      return {
        async completeTurn() {
          await sleep(15 + Math.floor(Math.random() * 20));
          remaining -= 1;
          if (remaining > 0) {
            return {
              output: "explore",
              finishReason: "tool_calls",
              toolCalls: [
                {
                  id: `c${turns - remaining}`,
                  name: "bash",
                  arguments: { command: "echo ok" },
                },
              ],
              usage: { inputTokens: 2, outputTokens: 1 },
            };
          }
          return {
            output: "done",
            finishReason: "stop",
            usage: { inputTokens: 2, outputTokens: 1 },
          };
        },
      };
    };

    // Use isolated providers directly (bypass full AgentToolLoop / workspace)
    // to assert router accounting under Promise.all concurrency.
    const taskA = createIsolatedTieredRouterTask({
      modelOverride: makeCountingModel(3),
      flagshipModelOverride: mockModel("flagship"),
    });
    const taskB = createIsolatedTieredRouterTask({
      modelOverride: makeCountingModel(5),
      flagshipModelOverride: mockModel("flagship"),
    });
    expect("missingKey" in taskA).toBe(false);
    expect("missingKey" in taskB).toBe(false);
    if ("missingKey" in taskA || "missingKey" in taskB) return;

    const runTurns = async (
      isolated: Exclude<
        ReturnType<typeof createIsolatedTieredRouterTask>,
        { missingKey: string }
      >,
      n: number,
    ) => {
      for (let i = 1; i <= n; i += 1) {
        await isolated.model.completeTurn({
          turn: i,
          systemPrompt: "sys",
          userPrompt: "fix",
          messages: [
            { role: "system", content: "sys" },
            { role: "user", content: "fix" },
          ],
          tools: [],
        });
      }
    };

    await Promise.all([runTurns(taskA, 3), runTurns(taskB, 5)]);

    const usageA = taskA.getTierUsage();
    const usageB = taskB.getTierUsage();
    expect(usageA.fast.calls + usageA.flagship.calls).toBe(3);
    expect(usageB.fast.calls + usageB.flagship.calls).toBe(5);
    // No cross-talk: A must not absorb B's calls.
    expect(usageA.fast.calls + usageA.flagship.calls).not.toBe(8);
    expect(usageB.fast.calls + usageB.flagship.calls).not.toBe(8);
  });

  it("does not read task.grading.mustTouchPaths for routing (V23)", async () => {
    const fast = mockModel("fast");
    const flagship = mockModel("flagship");
    const isolated = createIsolatedTieredRouterTask(
      {
        modelOverride: fast,
        flagshipModelOverride: flagship,
      },
      taskCtx("contract-migration", {
        // Grader metadata that V22 wrongly used to escalate on turn 1.
        mustTouchPaths: ["a.ts", "b.ts", "c.ts", "d.ts"],
      }),
    );
    expect("missingKey" in isolated).toBe(false);
    if ("missingKey" in isolated) return;

    await isolated.model.completeTurn({
      turn: 1,
      systemPrompt: "sys",
      userPrompt: "migrate",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "migrate" },
      ],
      tools: [],
    });
    expect(isolated.model.lastDecision()?.tier).toBe("fast");
    expect(flagship.calls).toHaveLength(0);
    expect(fast.calls).toHaveLength(1);
  });
});
