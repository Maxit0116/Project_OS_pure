/**
 * Path C V22 — Heterogeneous TieredModelRouter unit tests.
 *
 * All providers are in-memory mocks — zero live network / API keys.
 */
import { describe, expect, it } from "vitest";

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../../agent-tool-loop/types.js";
import {
  DEFAULT_HETEROGENEOUS_FAST_MODEL,
  DEFAULT_MAX_FLAGSHIP_TURNS_PER_TASK,
  TieredModelRouter,
  createHeterogeneousTieredProvider,
  createRouteSignalState,
  createTieredModelRouter,
  resolveFlagshipEnvConfig,
  resolveHeterogeneousTierConfig,
  routeContextFromSignals,
  type HeterogeneousTierDecision,
} from "../model-router.js";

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

describe("resolveHeterogeneousTierConfig", () => {
  it("applies defaults", () => {
    const cfg = resolveHeterogeneousTierConfig();
    expect(cfg.fastModel).toBe(DEFAULT_HETEROGENEOUS_FAST_MODEL);
    expect(cfg.maxFlagshipTurnsPerTask).toBe(DEFAULT_MAX_FLAGSHIP_TURNS_PER_TASK);
    expect(cfg.escalateOnDeadEndBreaker).toBe(true);
  });

  it("trims model ids and clamps caps", () => {
    const cfg = resolveHeterogeneousTierConfig({
      fastModel: "  deepseek-chat  ",
      flagshipModel: "  grok-heavy  ",
      maxFlagshipTurnsPerTask: 0,
    });
    expect(cfg.fastModel).toBe("deepseek-chat");
    expect(cfg.flagshipModel).toBe("grok-heavy");
    expect(cfg.maxFlagshipTurnsPerTask).toBe(DEFAULT_MAX_FLAGSHIP_TURNS_PER_TASK);
  });
});

describe("resolveFlagshipEnvConfig", () => {
  it("reports unavailable when no flagship key is set (no secrets leaked)", () => {
    const cfg = resolveFlagshipEnvConfig({});
    expect(cfg.available).toBe(false);
    expect(cfg.apiKey).toBeUndefined();
    expect(cfg.unavailableReason).toMatch(/unset/i);
    expect(JSON.stringify(cfg)).not.toMatch(/sk-|api[_-]?key\s*[:=]/i);
  });

  it("requires FLAGSHIP_BASE_URL even when a key is present", () => {
    const cfg = resolveFlagshipEnvConfig({
      FLAGSHIP_API_KEY: "test-flagship-key-not-real",
    });
    expect(cfg.available).toBe(false);
    expect(cfg.unavailableReason).toMatch(/FLAGSHIP_BASE_URL/i);
    expect(cfg.apiKey).toBeUndefined();
  });

  it("accepts GROK_BUILD_API_KEY + FLAGSHIP_BASE_URL", () => {
    const cfg = resolveFlagshipEnvConfig({
      GROK_BUILD_API_KEY: "test-grok-key-not-real",
      FLAGSHIP_BASE_URL: "https://flagship.example/v1",
      FLAGSHIP_MODEL: "flagship-xl",
    });
    expect(cfg.available).toBe(true);
    expect(cfg.baseUrl).toBe("https://flagship.example/v1");
    expect(cfg.model).toBe("flagship-xl");
    expect(cfg.apiKey).toBe("test-grok-key-not-real");
  });
});

describe("TieredModelRouter.route", () => {
  it("starts on fast for routine turns", () => {
    const router = createTieredModelRouter({
      fastModel: "deepseek-chat",
      flagshipModel: "flagship-xl",
    });
    const decision = router.route({});
    expect(decision).toEqual<HeterogeneousTierDecision>({
      tier: "fast",
      model: "deepseek-chat",
      reason: "routine",
    });
  });

  it("escalates on deadEndBreakerTriggers > 0", () => {
    const router = createTieredModelRouter({
      flagshipModel: "flagship-xl",
    });
    expect(router.route({ deadEndBreakerTriggers: 1 }).reason).toBe(
      "dead_end_breaker",
    );
    expect(router.route({ deadEndBreakerTriggers: 1 }).tier).toBe("flagship");
  });

  it("escalates on specVerifier catch", () => {
    const router = createTieredModelRouter({ flagshipModel: "flagship-xl" });
    const d = router.route({ specVerifierCatch: true });
    expect(d.tier).toBe("flagship");
    expect(d.reason).toBe("spec_verifier_catch");
  });

  it("escalates on DiffVerifier failure", () => {
    const router = createTieredModelRouter({ flagshipModel: "flagship-xl" });
    const d = router.route({ diffVerifierFailures: 2 });
    expect(d.tier).toBe("flagship");
    expect(d.reason).toBe("diff_verifier_failure");
  });

  it("escalates on high-complexity multi-file only when errors/retries also present (V23)", () => {
    const router = createTieredModelRouter({ flagshipModel: "flagship-xl" });
    // Clean multi-file alone stays on fast — no turn-1 flagship burn.
    expect(router.route({ highComplexityMultifile: true }).tier).toBe("fast");
    expect(router.route({ highComplexityMultifile: 5 }).tier).toBe("fast");
    expect(
      router.route({
        highComplexityMultifile: 5,
        hasErrorsOrRetries: true,
      }).reason,
    ).toBe("high_complexity_multifile");
    expect(
      router.route({
        highComplexityMultifile: true,
        hasErrorsOrRetries: true,
      }).reason,
    ).toBe("high_complexity_multifile");
    expect(router.route({ highComplexityMultifile: 1 }).tier).toBe("fast");
  });

  it("prioritizes dead-end breaker over other signals", () => {
    const router = createTieredModelRouter({ flagshipModel: "flagship-xl" });
    expect(
      router.route({
        deadEndBreakerTriggers: 1,
        specVerifierCatch: true,
        diffVerifierFailures: 3,
        highComplexityMultifile: true,
      }).reason,
    ).toBe("dead_end_breaker");
  });

  it("falls back to fast when flagship model is unset", () => {
    const router = createTieredModelRouter({ flagshipModel: "" });
    const d = router.route({ deadEndBreakerTriggers: 2 });
    expect(d.tier).toBe("fast");
    expect(d.reason).toBe("flagship_unavailable");
  });

  it("respects max flagship turn cap", () => {
    const router = createTieredModelRouter({
      flagshipModel: "flagship-xl",
      maxFlagshipTurnsPerTask: 2,
    });
    const flagship: HeterogeneousTierDecision = {
      tier: "flagship",
      model: "flagship-xl",
      reason: "dead_end_breaker",
    };
    router.recordUsage(flagship, { input: 1, output: 1 });
    router.recordUsage(flagship, { input: 1, output: 1 });
    const d = router.route({ deadEndBreakerTriggers: 9 });
    expect(d.tier).toBe("fast");
    expect(d.reason).toBe("max_flagship_cap");
  });
});

describe("routeContextFromSignals (V23)", () => {
  it("maps live signals without grader metadata", () => {
    const signals = createRouteSignalState();
    expect(routeContextFromSignals(signals).highComplexityMultifile).toBeUndefined();
    signals.touchedSourceFiles.add("a.ts");
    signals.touchedSourceFiles.add("b.ts");
    signals.touchedSourceFiles.add("c.ts");
    expect(routeContextFromSignals(signals).highComplexityMultifile).toBeUndefined();
    signals.diffVerifierFailures = 1;
    expect(routeContextFromSignals(signals).highComplexityMultifile).toBe(3);
    expect(routeContextFromSignals(signals).diffVerifierFailures).toBe(1);
  });
});

describe("TieredModelRouter telemetry", () => {
  it("tracks per-tier token/call/latency breakdown", () => {
    const router = new TieredModelRouter({
      fastModel: "deepseek-chat",
      flagshipModel: "flagship-xl",
    });
    router.recordUsage(
      { tier: "fast", model: "deepseek-chat", reason: "routine" },
      { input: 100, output: 20, latencyMs: 50 },
    );
    router.recordUsage(
      {
        tier: "flagship",
        model: "flagship-xl",
        reason: "dead_end_breaker",
      },
      { input: 400, output: 80, latencyMs: 200 },
    );
    const usage = router.getUsage();
    expect(usage.tierUsage.fast).toEqual({
      calls: 1,
      inputTokens: 100,
      outputTokens: 20,
      latencyMs: 50,
    });
    expect(usage.tierUsage.flagship).toEqual({
      calls: 1,
      inputTokens: 400,
      outputTokens: 80,
      latencyMs: 200,
    });
    expect(usage.fastTokens).toBe(120);
    expect(usage.flagshipTokens).toBe(480);
    expect(usage.escalationReasons).toEqual(["routine", "dead_end_breaker"]);
  });
});

describe("createHeterogeneousTieredProvider", () => {
  it("uses fast for routine turns and escalates to flagship on signals", async () => {
    const fast = mockModel("fast");
    const flagship = mockModel("flagship");
    let signals = { deadEndBreakerTriggers: 0 };
    const provider = createHeterogeneousTieredProvider({
      fast,
      flagship,
      router: {
        fastModel: "deepseek-chat",
        flagshipModel: "flagship-xl",
      },
      resolveContext: () => ({
        deadEndBreakerTriggers: signals.deadEndBreakerTriggers,
      }),
    });

    await provider.completeTurn(baseRequest());
    expect(fast.calls).toHaveLength(1);
    expect(flagship.calls).toHaveLength(0);
    expect(provider.lastDecision()?.tier).toBe("fast");

    signals = { deadEndBreakerTriggers: 1 };
    await provider.completeTurn(baseRequest({ turn: 2 }));
    expect(flagship.calls).toHaveLength(1);
    expect(provider.lastDecision()?.tier).toBe("flagship");
    expect(provider.lastDecision()?.reason).toBe("dead_end_breaker");

    const tierUsage = provider.getTierUsage();
    expect(tierUsage.fast.calls).toBe(1);
    expect(tierUsage.flagship.calls).toBe(1);
  });

  it("gracefully falls back to fast when flagship provider is unset (zero errors)", async () => {
    const fast = mockModel("fast");
    const provider = createHeterogeneousTieredProvider({
      fast,
      router: {
        fastModel: "deepseek-chat",
        flagshipModel: "flagship-xl",
      },
      resolveContext: () => ({ deadEndBreakerTriggers: 3 }),
    });

    const response = await provider.completeTurn(baseRequest());
    expect(response.output).toBe("fast:ok");
    expect(fast.calls).toHaveLength(1);
    expect(provider.lastDecision()?.tier).toBe("fast");
    expect(provider.lastDecision()?.reason).toBe("flagship_unavailable");
  });

  it("retries on fast after a flagship hard failure without throwing", async () => {
    const fast = mockModel("fast");
    const flagship = mockModel("flagship", async () => {
      throw new Error("flagship HTTP 503");
    });
    const provider = createHeterogeneousTieredProvider({
      fast,
      flagship,
      router: { flagshipModel: "flagship-xl" },
      resolveContext: () => ({ specVerifierCatch: true }),
    });

    const response = await provider.completeTurn(baseRequest());
    expect(response.output).toBe("fast:ok");
    expect(provider.lastDecision()?.reason).toBe("flagship_unavailable");
    // Subsequent escalations stay on fast.
    const next = await provider.completeTurn(baseRequest({ turn: 2 }));
    expect(next.output).toBe("fast:ok");
    expect(provider.router.isFlagshipAvailable()).toBe(false);
  });
});
