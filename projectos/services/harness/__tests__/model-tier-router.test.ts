/**
 * Path C V14-2 — Heterogeneous Model Tiering Router tests.
 *
 * All providers are in-memory mocks — zero live network / API keys.
 */
import { describe, expect, it, vi } from "vitest";

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../../agent-tool-loop/types.js";
import {
  DEFAULT_ESCALATE_ON_BEST_OF_N_ATTEMPT,
  DEFAULT_FAST_MODEL,
  DEFAULT_MAX_REASONING_TURNS_PER_TASK,
  DEFAULT_REASONING_MODEL,
  ModelTierRouter,
  createModelTierRouter,
  createTieredModelProvider,
  isReasoningModelId,
  isUnsupportedModelError,
  normalizeMessagesForModelTier,
  resolveModelTierConfig,
  type ModelTierDecision,
  type OpenAiCompatibleChatMessage,
} from "../model-tier-router.js";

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
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    },
  };
}

function baseRequest(
  overrides: Partial<AgentModelTurnRequest> = {},
): AgentModelTurnRequest {
  return {
    turn: 1,
    systemPrompt: "sys",
    userPrompt: "fix the bug",
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "fix the bug" },
    ],
    tools: [],
    ...overrides,
  };
}

const TOOL_TRANSCRIPT: OpenAiCompatibleChatMessage[] = [
  { role: "system", content: "You are a coding agent." },
  { role: "user", content: "Fix auth.ts" },
  {
    role: "assistant",
    content: null,
    reasoning_content: "I should inspect auth.ts first.",
    tool_calls: [
      {
        id: "call_1",
        type: "function",
        function: { name: "read_file", arguments: '{"path":"src/auth.ts"}' },
      },
    ],
  },
  {
    role: "tool",
    tool_call_id: "call_1",
    content: "export function check() { return false }",
  },
  {
    role: "assistant",
    content: "I'll edit the guard.",
    reasoning_content: "Root cause: missing tenant fence.",
    tool_calls: [
      {
        id: "call_2",
        type: "function",
        function: {
          name: "edit_file",
          arguments: '{"path":"src/auth.ts","old":"a","new":"b"}',
        },
      },
    ],
  },
  {
    role: "tool",
    tool_call_id: "call_2",
    content: "ok",
  },
];

describe("resolveModelTierConfig / defaults", () => {
  it("fills DeepSeek defaults", () => {
    const config = resolveModelTierConfig();
    expect(config.fastModel).toBe(DEFAULT_FAST_MODEL);
    expect(config.reasoningModel).toBe(DEFAULT_REASONING_MODEL);
    expect(config.escalateOnBestOfNAttempt).toBe(
      DEFAULT_ESCALATE_ON_BEST_OF_N_ATTEMPT,
    );
    expect(config.escalateOnVerifierFailure).toBe(true);
    expect(config.escalateOnStuckTurn).toBe(true);
    expect(config.maxReasoningTurnsPerTask).toBe(
      DEFAULT_MAX_REASONING_TURNS_PER_TASK,
    );
  });

  it("honors overrides and clamps invalid ints", () => {
    const config = resolveModelTierConfig({
      fastModel: " gpt-fast ",
      reasoningModel: " gpt-deep ",
      escalateOnBestOfNAttempt: 0,
      maxReasoningTurnsPerTask: -3,
      escalateOnVerifierFailure: false,
      escalateOnStuckTurn: false,
    });
    expect(config.fastModel).toBe("gpt-fast");
    expect(config.reasoningModel).toBe("gpt-deep");
    expect(config.escalateOnBestOfNAttempt).toBe(
      DEFAULT_ESCALATE_ON_BEST_OF_N_ATTEMPT,
    );
    expect(config.maxReasoningTurnsPerTask).toBe(
      DEFAULT_MAX_REASONING_TURNS_PER_TASK,
    );
    expect(config.escalateOnVerifierFailure).toBe(false);
    expect(config.escalateOnStuckTurn).toBe(false);
  });
});

describe("ModelTierRouter — routing decisions", () => {
  it("routes routine turns to the fast tier", () => {
    const router = createModelTierRouter();
    const decision = router.route({});
    expect(decision).toEqual<ModelTierDecision>({
      tier: "fast",
      model: DEFAULT_FAST_MODEL,
      reason: "routine",
    });
  });

  it("escalates Best-of-N Attempt >= 2 to reasoning", () => {
    const router = createModelTierRouter();
    expect(router.route({ bestOfNAttempt: 1 }).tier).toBe("fast");
    expect(router.route({ bestOfNAttempt: 1 }).reason).toBe("routine");

    const attempt2 = router.route({ bestOfNAttempt: 2 });
    expect(attempt2).toEqual({
      tier: "reasoning",
      model: DEFAULT_REASONING_MODEL,
      reason: "best_of_n_attempt",
    });

    const attempt3 = router.route({ bestOfNAttempt: 3 });
    expect(attempt3.tier).toBe("reasoning");
    expect(attempt3.reason).toBe("best_of_n_attempt");
  });

  it("honors a custom escalateOnBestOfNAttempt threshold", () => {
    const router = createModelTierRouter({ escalateOnBestOfNAttempt: 3 });
    expect(router.route({ bestOfNAttempt: 2 }).tier).toBe("fast");
    expect(router.route({ bestOfNAttempt: 3 }).reason).toBe("best_of_n_attempt");
  });

  it("escalates on DiffVerifier failure", () => {
    const router = createModelTierRouter();
    const decision = router.route({ verifierFailure: true });
    expect(decision).toEqual({
      tier: "reasoning",
      model: DEFAULT_REASONING_MODEL,
      reason: "verifier_failure",
    });
  });

  it("does not escalate verifier failure when disabled", () => {
    const router = createModelTierRouter({
      escalateOnVerifierFailure: false,
    });
    expect(router.route({ verifierFailure: true }).tier).toBe("fast");
  });

  it("escalates on stuck-turn / zero-diff stall", () => {
    const router = createModelTierRouter();
    const decision = router.route({ stuckTurn: true });
    expect(decision).toEqual({
      tier: "reasoning",
      model: DEFAULT_REASONING_MODEL,
      reason: "stuck_turn",
    });
  });

  it("prefers verifier_failure over stuck / best-of-n when multiple fire", () => {
    const router = createModelTierRouter();
    const decision = router.route({
      verifierFailure: true,
      stuckTurn: true,
      bestOfNAttempt: 2,
    });
    expect(decision.reason).toBe("verifier_failure");
    expect(decision.tier).toBe("reasoning");
  });

  it("prefers stuck_turn over best-of-n when verifier is quiet", () => {
    const router = createModelTierRouter();
    const decision = router.route({
      stuckTurn: true,
      bestOfNAttempt: 2,
    });
    expect(decision.reason).toBe("stuck_turn");
  });

  it("enforces maxReasoningTurnsPerTask cap", () => {
    const router = createModelTierRouter({ maxReasoningTurnsPerTask: 2 });

    const first = router.route({ verifierFailure: true });
    expect(first.tier).toBe("reasoning");
    router.recordUsage(first, { input: 100, output: 50 });

    const second = router.route({ stuckTurn: true });
    expect(second.tier).toBe("reasoning");
    router.recordUsage(second, { input: 20, output: 10 });

    const capped = router.route({ bestOfNAttempt: 2, verifierFailure: true });
    expect(capped).toEqual({
      tier: "fast",
      model: DEFAULT_FAST_MODEL,
      reason: "max_reasoning_cap",
    });
  });

  it("falls back to fast when reasoningModel is unset", () => {
    const router = createModelTierRouter({ reasoningModel: "   " });
    const decision = router.route({ verifierFailure: true, stuckTurn: true });
    expect(decision).toEqual({
      tier: "fast",
      model: DEFAULT_FAST_MODEL,
      reason: "reasoning_model_unset",
    });
    expect(router.isReasoningAvailable()).toBe(false);
  });

  it("falls back after markReasoningUnsupported", () => {
    const router = createModelTierRouter();
    router.markReasoningUnsupported(new Error("Unsupported model"));
    const decision = router.route({ bestOfNAttempt: 2 });
    expect(decision.reason).toBe("unsupported_model_fallback");
    expect(decision.tier).toBe("fast");
  });

  it("honors forceTier overrides", () => {
    const router = createModelTierRouter();
    expect(router.route({ forceTier: "reasoning", bestOfNAttempt: 1 }).tier).toBe(
      "reasoning",
    );
    expect(
      router.route({ forceTier: "fast", verifierFailure: true }).tier,
    ).toBe("fast");
  });
});

describe("ModelTierRouter — telemetry", () => {
  it("tracks fast/reasoning turns, tokens, and escalationReasons", () => {
    const router = createModelTierRouter({ maxReasoningTurnsPerTask: 8 });

    const routine = router.route({});
    router.recordUsage(routine, { input: 40, output: 10 });

    const bon = router.route({ bestOfNAttempt: 2 });
    router.recordUsage(bon, { input: 200, output: 80 });

    const verifier = router.route({ verifierFailure: true });
    router.recordUsage(verifier, { input: 50, output: 25 });

    const stuck = router.route({ stuckTurn: true });
    router.recordUsage(stuck, { input: 10, output: 5 });

    const usage = router.getUsage();
    expect(usage.fastTurns).toBe(1);
    expect(usage.reasoningTurns).toBe(3);
    expect(usage.fastTokens).toBe(50);
    expect(usage.reasoningTokens).toBe(200 + 80 + 50 + 25 + 10 + 5);
    expect(usage.escalationReasons).toEqual([
      "routine",
      "best_of_n_attempt",
      "verifier_failure",
      "stuck_turn",
    ]);

    // getUsage returns a copy
    usage.escalationReasons.push("routine");
    expect(router.getUsage().escalationReasons).toHaveLength(4);

    router.resetUsage();
    expect(router.getUsage()).toEqual({
      fastTurns: 0,
      reasoningTurns: 0,
      fastTokens: 0,
      reasoningTokens: 0,
      escalationReasons: [],
    });
    expect(router.isReasoningAvailable()).toBe(true);
  });
});

describe("normalizeMessagesForModelTier", () => {
  it("strips reasoning_content when handing off to deepseek-chat / fast", () => {
    const normalized = normalizeMessagesForModelTier(
      TOOL_TRANSCRIPT,
      "deepseek-chat",
    );
    expect(normalized).toHaveLength(TOOL_TRANSCRIPT.length);
    for (const message of normalized) {
      expect(message).not.toHaveProperty("reasoning_content");
      expect(message).not.toHaveProperty("reasoning");
    }
    // Tool pairing preserved.
    expect(normalized[2]?.tool_calls).toEqual(TOOL_TRANSCRIPT[2]?.tool_calls);
    expect(normalized[3]).toEqual(TOOL_TRANSCRIPT[3]);
    expect(normalized[5]).toEqual(TOOL_TRANSCRIPT[5]);
    expect(normalized[2]?.content).toBeNull();
    expect(normalized[4]?.content).toBe("I'll edit the guard.");
  });

  it("preserves reasoning_content for deepseek-reasoner / reasoning tier", () => {
    const normalized = normalizeMessagesForModelTier(
      TOOL_TRANSCRIPT,
      "deepseek-reasoner",
    );
    expect(normalized[2]?.reasoning_content).toBe(
      "I should inspect auth.ts first.",
    );
    expect(normalized[4]?.reasoning_content).toBe(
      "Root cause: missing tenant fence.",
    );
    expect(normalized[2]?.tool_calls).toEqual(TOOL_TRANSCRIPT[2]?.tool_calls);
  });

  it("accepts ModelTierDecision / tier / model id targets", () => {
    const decision: ModelTierDecision = {
      tier: "fast",
      model: DEFAULT_FAST_MODEL,
      reason: "routine",
    };
    expect(
      normalizeMessagesForModelTier(TOOL_TRANSCRIPT, decision)[2],
    ).not.toHaveProperty("reasoning_content");

    expect(
      normalizeMessagesForModelTier(TOOL_TRANSCRIPT, "reasoning")[2],
    ).toHaveProperty("reasoning_content");

    expect(
      normalizeMessagesForModelTier(TOOL_TRANSCRIPT, {
        tier: "reasoning",
        model: DEFAULT_REASONING_MODEL,
      })[4],
    ).toHaveProperty("reasoning_content");
  });

  it("drops empty/null reasoning fields even when preserving", () => {
    const messages: OpenAiCompatibleChatMessage[] = [
      {
        role: "assistant",
        content: "hi",
        reasoning_content: "",
        reasoning: null,
      },
    ];
    const normalized = normalizeMessagesForModelTier(messages, "reasoning");
    expect(normalized[0]).not.toHaveProperty("reasoning_content");
    expect(normalized[0]).not.toHaveProperty("reasoning");
  });

  it("also strips provider `reasoning` alias on fast handoff", () => {
    const messages: OpenAiCompatibleChatMessage[] = [
      {
        role: "assistant",
        content: "done",
        reasoning: "internal CoT",
        reasoning_content: "deepseek CoT",
      },
    ];
    const normalized = normalizeMessagesForModelTier(messages, "fast");
    expect(normalized[0]).toEqual({ role: "assistant", content: "done" });
  });
});

describe("isReasoningModelId / isUnsupportedModelError", () => {
  it("recognizes reasoner-like model ids", () => {
    expect(isReasoningModelId("deepseek-reasoner")).toBe(true);
    expect(isReasoningModelId("openai/o1-reasoner")).toBe(true);
    expect(isReasoningModelId("deepseek-chat")).toBe(false);
    expect(isReasoningModelId("")).toBe(false);
  });

  it("detects unsupported-model provider errors", () => {
    expect(
      isUnsupportedModelError(new Error("Unsupported model: deepseek-reasoner")),
    ).toBe(true);
    expect(
      isUnsupportedModelError(
        new Error("HTTP 400: model deepseek-reasoner is invalid"),
      ),
    ).toBe(true);
    expect(
      isUnsupportedModelError(new Error("HTTP 404: model not found")),
    ).toBe(true);
    expect(isUnsupportedModelError(new Error("rate limit exceeded"))).toBe(
      false,
    );
  });
});

describe("createTieredModelProvider", () => {
  it("uses the fast model for routine turns without changing the loop surface", async () => {
    const fast = mockModel("fast");
    const reasoning = mockModel("reasoning");
    const provider = createTieredModelProvider({
      fast,
      reasoning,
      resolveContext: () => ({}),
    });

    const response = await provider.completeTurn(baseRequest());
    expect(response.output).toBe("fast:ok");
    expect(fast.calls).toHaveLength(1);
    expect(reasoning.calls).toHaveLength(0);
    expect(provider.lastDecision()?.tier).toBe("fast");
    expect(fast.calls[0]?.modelId).toBe(DEFAULT_FAST_MODEL);
  });

  it("routes Best-of-N attempt >= 2 and verifier/stuck signals to reasoning", async () => {
    const fast = mockModel("fast");
    const reasoning = mockModel("reasoning");
    let ctx = { bestOfNAttempt: 2 };
    const provider = createTieredModelProvider({
      fast,
      reasoning,
      resolveContext: () => ctx,
    });

    await provider.completeTurn(baseRequest({ turn: 1 }));
    expect(reasoning.calls).toHaveLength(1);
    expect(provider.lastDecision()?.reason).toBe("best_of_n_attempt");
    expect(reasoning.calls[0]?.modelId).toBe(DEFAULT_REASONING_MODEL);

    ctx = { verifierFailure: true } as typeof ctx;
    await provider.completeTurn(baseRequest({ turn: 2 }));
    expect(provider.lastDecision()?.reason).toBe("verifier_failure");

    ctx = { stuckTurn: true } as typeof ctx;
    await provider.completeTurn(baseRequest({ turn: 3 }));
    expect(provider.lastDecision()?.reason).toBe("stuck_turn");
    expect(reasoning.calls).toHaveLength(3);
    expect(fast.calls).toHaveLength(0);

    const usage = provider.getUsage();
    expect(usage.reasoningTurns).toBe(3);
    expect(usage.fastTurns).toBe(0);
    expect(usage.escalationReasons).toEqual([
      "best_of_n_attempt",
      "verifier_failure",
      "stuck_turn",
    ]);
  });

  it("fail-safes to fast when reasoningModel is unset on the router", async () => {
    const fast = mockModel("fast");
    const reasoning = mockModel("reasoning");
    const provider = createTieredModelProvider({
      router: { reasoningModel: "" },
      fast,
      reasoning,
      resolveContext: () => ({ verifierFailure: true }),
    });

    const response = await provider.completeTurn(baseRequest());
    expect(response.output).toBe("fast:ok");
    expect(fast.calls).toHaveLength(1);
    expect(reasoning.calls).toHaveLength(0);
    expect(provider.lastDecision()?.reason).toBe("reasoning_model_unset");
  });

  it("fail-safes to fast when the reasoning provider is omitted", async () => {
    const fast = mockModel("fast");
    const provider = createTieredModelProvider({
      fast,
      resolveContext: () => ({ bestOfNAttempt: 2 }),
    });

    await provider.completeTurn(baseRequest());
    expect(fast.calls).toHaveLength(1);
    expect(provider.lastDecision()?.tier).toBe("fast");
    expect(provider.lastDecision()?.reason).toBe("reasoning_model_unset");
  });

  it("retries on fast after an unsupported-model error from reasoning", async () => {
    const fast = mockModel("fast");
    const reasoning = mockModel("reasoning", async () => {
      throw new Error(
        "HTTP 400: Unsupported model deepseek-reasoner for this endpoint",
      );
    });
    const provider = createTieredModelProvider({
      fast,
      reasoning,
      resolveContext: () => ({ stuckTurn: true }),
    });

    const response = await provider.completeTurn(baseRequest());
    expect(response.output).toBe("fast:ok");
    expect(reasoning.calls).toHaveLength(1);
    expect(fast.calls).toHaveLength(1);
    expect(provider.lastDecision()?.reason).toBe("unsupported_model_fallback");

    // Subsequent escalations stay on fast.
    await provider.completeTurn(baseRequest({ turn: 2 }));
    expect(reasoning.calls).toHaveLength(1);
    expect(fast.calls).toHaveLength(2);
    expect(provider.lastDecision()?.reason).toBe("unsupported_model_fallback");
  });

  it("re-throws non-unsupported reasoning errors", async () => {
    const fast = mockModel("fast");
    const reasoning = mockModel("reasoning", async () => {
      throw new Error("rate limit exceeded");
    });
    const provider = createTieredModelProvider({
      fast,
      reasoning,
      resolveContext: () => ({ verifierFailure: true }),
    });

    await expect(provider.completeTurn(baseRequest())).rejects.toThrow(
      /rate limit/i,
    );
    expect(fast.calls).toHaveLength(0);
  });

  it("shares an injected ModelTierRouter instance for accounting", async () => {
    const router = new ModelTierRouter({ maxReasoningTurnsPerTask: 1 });
    const fast = mockModel("fast");
    const reasoning = mockModel("reasoning");
    const provider = createTieredModelProvider({
      router,
      fast,
      reasoning,
      resolveContext: () => ({ verifierFailure: true }),
    });

    await provider.completeTurn(baseRequest({ turn: 1 }));
    expect(provider.lastDecision()?.tier).toBe("reasoning");

    await provider.completeTurn(baseRequest({ turn: 2 }));
    expect(provider.lastDecision()?.reason).toBe("max_reasoning_cap");
    expect(fast.calls).toHaveLength(1);
    expect(reasoning.calls).toHaveLength(1);
    expect(router.getUsage().reasoningTurns).toBe(1);
    expect(router.getUsage().fastTurns).toBe(1);
  });
});

describe("exports smoke (harness barrel)", () => {
  it("createModelTierRouter is deterministic across identical contexts", () => {
    const spy = vi.fn();
    const a = createModelTierRouter();
    const b = createModelTierRouter();
    const ctx = { bestOfNAttempt: 2, verifierFailure: true };
    expect(a.route(ctx)).toEqual(b.route(ctx));
    spy(a.route(ctx));
    expect(spy).toHaveBeenCalledOnce();
  });
});
