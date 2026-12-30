import { describe, expect, it } from "vitest";

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";
import { inferModelPhase } from "./phase-infer.js";
import { createModelTierRouter } from "./router.js";
import { createRoutedAgentToolLoopModel } from "./routed-model.js";

class ScriptedModel implements AgentToolLoopModel {
  readonly requests: AgentModelTurnRequest[] = [];
  constructor(
    private readonly impl: (
      request: AgentModelTurnRequest,
    ) => Promise<AgentModelTurnResponse> | AgentModelTurnResponse,
  ) {}

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    return this.impl(request);
  }
}

function baseRequest(
  overrides: Partial<AgentModelTurnRequest> = {},
): AgentModelTurnRequest {
  return {
    turn: 1,
    systemPrompt: "sys",
    userPrompt: "do the thing",
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "do the thing" },
    ],
    tools: [],
    ...overrides,
  };
}

describe("inferModelPhase", () => {
  it("prefers override, then summarizer, verifier, planner, coder", () => {
    expect(
      inferModelPhase({ turn: 3, phaseOverride: "verifier" }),
    ).toBe("verifier");
    expect(inferModelPhase({ turn: 2, isCompacting: true })).toBe("summarizer");
    expect(
      inferModelPhase({
        turn: 3,
        previousToolNames: ["run_diagnostics"],
      }),
    ).toBe("verifier");
    expect(
      inferModelPhase({
        turn: 1,
        planningEnabled: true,
        hasPlan: false,
      }),
    ).toBe("planner");
    expect(inferModelPhase({ turn: 2 })).toBe("coder");
  });

  it("routes V5 tools into verifier / planner phases", () => {
    expect(
      inferModelPhase({
        turn: 4,
        previousToolNames: ["select_impacted_tests"],
      }),
    ).toBe("verifier");
    expect(
      inferModelPhase({
        turn: 4,
        previousToolNames: ["lsp_definition", "lsp_references"],
      }),
    ).toBe("verifier");
    expect(
      inferModelPhase({
        turn: 3,
        planningEnabled: true,
        hasPlan: true,
        previousToolNames: ["delegate_subtask"],
      }),
    ).toBe("planner");
    // Multi-file edit / AST rename stay on the coder tier by default.
    expect(
      inferModelPhase({
        turn: 3,
        previousToolNames: ["apply_multi_file_patch", "refactor_symbol"],
      }),
    ).toBe("coder");
  });
});

describe("createRoutedAgentToolLoopModel", () => {
  it("attaches routed phase/model/effort onto the turn request", async () => {
    const primary = new ScriptedModel(async () => ({
      output: "ok",
      finishReason: "stop",
      usage: { inputTokens: 1, outputTokens: 1 },
    }));
    const router = createModelTierRouter({
      primaryModelId: "primary",
      primaryProvider: "anthropic",
      roles: {
        planner: { modelId: "opus-planner", effort: "high" },
      },
    });
    const routed = createRoutedAgentToolLoopModel({
      router,
      primary,
      resolvePhase: () => "planner",
    });

    await routed.completeTurn(baseRequest());
    expect(primary.requests[0]?.phase).toBe("planner");
    expect(primary.requests[0]?.modelId).toBe("opus-planner");
    expect(primary.requests[0]?.effort).toBe("high");
    expect(routed.lastTurnMeta()?.selection.modelId).toBe("opus-planner");
  });

  it("falls back to primary on rate-limit when a tier model fails", async () => {
    const calls: string[] = [];
    const primary = new ScriptedModel(async (request) => {
      calls.push(`primary:${request.modelId ?? "none"}`);
      return { output: "recovered", finishReason: "stop" };
    });
    const tierModel = new ScriptedModel(async () => {
      calls.push("tier");
      const err = Object.assign(new Error("rate limited"), { status: 429 });
      throw err;
    });
    const router = createModelTierRouter({
      primaryModelId: "primary",
      primaryProvider: "anthropic",
      roles: { coder: { modelId: "tier-model" } },
    });
    const routed = createRoutedAgentToolLoopModel({
      router,
      primary,
      resolvePhase: () => "coder",
      resolveModel: ({ selection }) =>
        selection.modelId === "tier-model" ? tierModel : primary,
    });

    const response = await routed.completeTurn(baseRequest({ phase: "coder" }));
    expect(response.output).toBe("recovered");
    expect(calls).toEqual(["tier", "primary:primary"]);
    expect(routed.lastTurnMeta()?.selection.usedFallback).toBe(true);
    expect(routed.lastTurnMeta()?.selection.fallbackReason).toBe("rate_limit");
    expect(routed.lastTurnMeta()?.attempts).toBe(2);
  });

  it("does not fallback when fallbackToPrimaryOnError is false", async () => {
    const primary = new ScriptedModel(async () => ({ output: "n/a" }));
    const failing = new ScriptedModel(async () => {
      throw Object.assign(new Error("rate limited"), { status: 429 });
    });
    const router = createModelTierRouter({
      primaryModelId: "primary",
      fallbackToPrimaryOnError: false,
      roles: { coder: { modelId: "tier-model" } },
    });
    const routed = createRoutedAgentToolLoopModel({
      router,
      primary,
      resolvePhase: () => "coder",
      resolveModel: () => failing,
    });

    await expect(routed.completeTurn(baseRequest())).rejects.toThrow(
      /rate limited/i,
    );
  });

  it("resolves preferLowerCost through the router", async () => {
    const primary = new ScriptedModel(async () => ({ output: "ok" }));
    const router = createModelTierRouter({
      primaryModelId: "primary",
      primaryProvider: "anthropic",
    });
    let prefer = false;
    const routed = createRoutedAgentToolLoopModel({
      router,
      primary,
      resolvePhase: () => "planner",
      preferLowerCost: () => prefer,
    });

    await routed.completeTurn(baseRequest());
    expect(routed.lastTurnMeta()?.selection.tier).toBe("deep");

    prefer = true;
    await routed.completeTurn(baseRequest({ turn: 2 }));
    expect(routed.lastTurnMeta()?.selection.tier).toBe("balanced");
  });
});
