import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "../types.js";
import { buildCacheablePrefix, canonicalizeTools } from "./prefix-stability.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-tier-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
  return root;
}

class ScriptedModel implements AgentToolLoopModel {
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];

  constructor(private readonly responses: AgentModelTurnResponse[]) {}

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    const next = this.responses[this.index];
    this.index += 1;
    if (!next) return { output: "done", finishReason: "stop" };
    return next;
  }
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

describe("AgentToolLoop AG-12 model tiering integration", () => {
  it("keeps cacheable prefix byte-stable across multi-turn coding runs", async () => {
    const root = tempWorkspace();
    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      {
        output: "explore",
        toolCalls: [
          { id: "t1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: {
          inputTokens: 50,
          outputTokens: 10,
          cacheCreationInputTokens: 40,
        },
      },
      {
        output: "done after read",
        finishReason: "stop",
        usage: {
          inputTokens: 60,
          outputTokens: 8,
          cacheReadInputTokens: 40,
        },
      },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_stable_prefix",
      userPrompt: "Inspect src/a.ts and summarize.",
      systemPrompt: "You are a careful coding agent.",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 4 },
      // Read-only summarize fixture — isolate from V30 pre-finish gates.
      completionAndCheckpointGuard: false,
      modelTiering: {
        router: {
          primaryModelId: "primary",
          primaryProvider: "anthropic",
        },
        promptCache: true,
      },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    expect(model.requests.length).toBe(2);

    const prefixHashes = model.requests.map((request) =>
      buildCacheablePrefix({
        systemPrompt: request.systemPrompt,
        tools: request.tools,
      }).prefixHash,
    );
    expect(prefixHashes[0]).toBe(prefixHashes[1]);

    // Tool order is canonicalized for every turn.
    expect(model.requests[0]!.tools.map((t) => t.function.name)).toEqual(
      canonicalizeTools(model.requests[0]!.tools).map((t) => t.function.name),
    );
    expect(model.requests[0]!.systemPrompt).toBe(model.requests[1]!.systemPrompt);

    const cacheEvents = events.filter((e) => e.kind === "prompt_cache");
    expect(cacheEvents.length).toBe(2);
    expect(cacheEvents[0]).toMatchObject({ prefixStable: true });
    expect(cacheEvents[1]).toMatchObject({ prefixStable: true });
    expect(cacheEvents[0]?.prefixHash).toBe(cacheEvents[1]?.prefixHash);

    expect(result.tiering?.promptCache?.uniquePrefixHashes).toBe(1);
    expect(result.tiering?.promptCache?.stableTransitions).toBe(1);
    expect(result.usage.cacheReadInputTokens).toBe(40);
    expect(result.usage.cacheCreationInputTokens).toBe(40);
  });

  it("emits model_tier events and uses planner then coder phases", async () => {
    const root = tempWorkspace();
    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      {
        output: "planning",
        toolCalls: [
          {
            id: "p1",
            name: "create_plan",
            arguments: {
              goal: "inspect file",
              subtasks: [{ id: "s1", title: "read", dependsOn: [] }],
            },
          },
        ],
        usage: { inputTokens: 20, outputTokens: 5 },
      },
      {
        output: "coding",
        toolCalls: [
          { id: "t1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: { inputTokens: 25, outputTokens: 5 },
      },
      {
        output: "done",
        finishReason: "stop",
        usage: { inputTokens: 15, outputTokens: 5 },
      },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_phases",
      userPrompt: "Plan then read src/a.ts",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 6 },
      planning: true,
      modelTiering: {
        router: {
          primaryModelId: "primary",
          primaryProvider: "anthropic",
          roles: {
            planner: { modelId: "planner-model" },
            coder: { modelId: "coder-model" },
          },
        },
      },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    const tierEvents = events.filter((e) => e.kind === "model_tier");
    expect(tierEvents.length).toBeGreaterThanOrEqual(2);
    expect(tierEvents[0]?.phase).toBe("planner");
    expect(model.requests[0]?.phase).toBe("planner");
    expect(model.requests[0]?.modelId).toBe("planner-model");

    // After create_plan, next turn stays planner (previous tools were planning),
    // then subsequent turns move to coder.
    expect(result.turns.some((t) => t.phase === "planner")).toBe(true);
  });

  it("hard-stops when the run cost budget is exceeded", async () => {
    const root = tempWorkspace();
    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      {
        output: "turn1",
        toolCalls: [
          { id: "t1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: { inputTokens: 5, outputTokens: 0 },
      },
      {
        output: "turn2 should stop",
        toolCalls: [
          { id: "t2", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
        usage: { inputTokens: 5, outputTokens: 0 },
      },
      {
        output: "should not run",
        finishReason: "stop",
        usage: { inputTokens: 1, outputTokens: 1 },
      },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_cost_budget",
      userPrompt: "Keep going",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 10 },
      modelTiering: {
        router: { primaryModelId: "primary" },
        runBudget: {
          maxCostUsd: 10,
          softCostRatio: 0.4,
          pricing: {
            inputPerMillion: 1_000_000, // $1 per token
            outputPerMillion: 0,
          },
        },
      },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("budget_exhausted");
    expect(result.stopReason).toBe("cost_budget");
    expect(
      events.some(
        (e) => e.kind === "budget" && e.reason === "soft_cost_warning",
      ),
    ).toBe(true);
    expect(
      events.some((e) => e.kind === "budget" && e.reason === "cost_budget"),
    ).toBe(true);
    // Soft warning on first turn ($5), hard stop on second ($10).
    expect(model.requests.length).toBe(2);
    expect(result.usage.estimatedCostUsd).toBe(10);
  });

  it("remains backward-compatible when modelTiering is omitted", async () => {
    const root = tempWorkspace();
    const model = new ScriptedModel([
      { output: "all done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_compat",
      userPrompt: "Say hi",
      model,
      policy: policyForSrc(),
    });
    expect(result.status).toBe("completed");
    expect(result.tiering).toBeUndefined();
    expect(model.requests[0]?.phase).toBeUndefined();
    expect(model.requests[0]?.modelId).toBeUndefined();
  });
});
