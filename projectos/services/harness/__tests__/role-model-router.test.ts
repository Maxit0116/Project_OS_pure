/**
 * Milestone X1-D — RoleModelRouter + DualEngineRoutingPolicy unit tests.
 *
 * 100% offline / deterministic — no API keys, no network.
 */
import { describe, expect, it } from "vitest";

import {
  AGENT_COGNITIVE_ROLES,
  DualEngineRoutingPolicy,
  NATIVE_LOOP_ENGINE,
  RoleModelRouter,
  asDualEngineId,
  createDualEngineRoutingPolicy,
  createRoleModelRouter,
  resolveRoleModelRouterConfig,
  type DualEngineId,
  type EngineHealthSnapshot,
} from "../role-model-router.js";

function allHealthy(
  ids: readonly DualEngineId[],
  healthById: Partial<Record<DualEngineId, number>> = {},
): EngineHealthSnapshot[] {
  return ids.map((id) => {
    const snapshot: EngineHealthSnapshot = { id, available: true };
    const health = healthById[id];
    if (typeof health === "number") snapshot.health = health;
    return snapshot;
  });
}

describe("resolveRoleModelRouterConfig", () => {
  it("applies default preferred tiers and pricing", () => {
    const cfg = resolveRoleModelRouterConfig({
      tiers: {
        reasoning: "deepseek-reasoner",
        fast_coding: "deepseek-chat",
        lightweight: "deepseek-chat-lite",
      },
    });
    expect(cfg.rolePreferredTier.planner).toBe("reasoning");
    expect(cfg.rolePreferredTier.executor).toBe("fast_coding");
    expect(cfg.rolePreferredTier.scout).toBe("lightweight");
    expect(cfg.tiers.reasoning.pricing.inputUsdPer1M).toBeGreaterThan(0);
    expect(cfg.tiers.lightweight.fallbackChain[0]).toBe("lightweight");
  });

  it("accepts partial ModelTierSlot objects and trims model ids", () => {
    const cfg = resolveRoleModelRouterConfig({
      tiers: {
        reasoning: {
          model: "  flagship-r1  ",
          pricing: { inputUsdPer1M: 1, outputUsdPer1M: 2 },
        },
        fast_coding: "  coder  ",
      },
    });
    expect(cfg.tiers.reasoning.model).toBe("flagship-r1");
    expect(cfg.tiers.reasoning.pricing.outputUsdPer1M).toBe(2);
    expect(cfg.tiers.fast_coding.model).toBe("coder");
    expect(cfg.tiers.lightweight.model).toBe("");
  });
});

describe("RoleModelRouter", () => {
  it("routes each cognitive role to its preferred tier when all tiers exist", () => {
    const router = createRoleModelRouter({
      tiers: {
        reasoning: "reasoner",
        fast_coding: "coder",
        lightweight: "lite",
      },
    });

    expect(router.route("planner")).toMatchObject({
      role: "planner",
      selectedTier: "reasoning",
      model: "reasoner",
      fallbackUsed: false,
      reason: "preferred_tier",
    });
    expect(router.route("executor")).toMatchObject({
      role: "executor",
      selectedTier: "fast_coding",
      model: "coder",
      fallbackUsed: false,
    });
    expect(router.route("summarizer")).toMatchObject({
      role: "summarizer",
      selectedTier: "lightweight",
      model: "lite",
      fallbackUsed: false,
    });
    expect(router.route("root_cause_diagnoser").selectedTier).toBe("reasoning");
    expect(router.route("verifier").selectedTier).toBe("reasoning");
    expect(router.route("scout").selectedTier).toBe("lightweight");
  });

  it("gracefully maps every role onto a single configured model (DeepSeek-only)", () => {
    const router = new RoleModelRouter({
      tiers: {
        reasoning: "",
        fast_coding: "deepseek-chat",
        lightweight: "",
      },
    });

    expect(router.availableModels()).toEqual(["deepseek-chat"]);

    for (const role of AGENT_COGNITIVE_ROLES) {
      const decision = router.route(role);
      expect(decision.model).toBe("deepseek-chat");
      expect(decision.role).toBe(role);
      expect(decision.reason).toBe("single_model_fallback");
      expect(typeof decision.fallbackUsed).toBe("boolean");
      expect(decision.pricing.inputUsdPer1M).toBeGreaterThanOrEqual(0);
    }

    // Planner preferred reasoning, so single-model path records fallbackUsed.
    expect(router.route("planner").fallbackUsed).toBe(true);
    // Executor preferred fast_coding — same as the sole model tier.
    expect(router.route("executor").fallbackUsed).toBe(false);
  });

  it("treats identical model ids across tiers as a single-model environment", () => {
    const router = createRoleModelRouter({
      tiers: {
        reasoning: "deepseek-chat",
        fast_coding: "deepseek-chat",
        lightweight: "deepseek-chat",
      },
    });
    const decision = router.route("verifier");
    expect(decision.reason).toBe("single_model_fallback");
    expect(decision.model).toBe("deepseek-chat");
  });

  it("falls back along the tier chain when preferred model is unset", () => {
    const router = createRoleModelRouter({
      tiers: {
        reasoning: "",
        fast_coding: "coder",
        lightweight: "lite",
      },
    });
    // Two distinct models → not single-model grace; planner uses chain.
    const decision = router.route("planner");
    expect(decision.reason).toBe("tier_fallback");
    expect(decision.fallbackUsed).toBe(true);
    expect(decision.selectedTier).toBe("fast_coding");
    expect(decision.model).toBe("coder");
  });

  it("downgrades executor/summarizer under compact_and_downgrade", () => {
    const router = createRoleModelRouter({
      tiers: {
        reasoning: "reasoner",
        fast_coding: "coder",
        lightweight: "lite",
      },
    });

    expect(
      router.route("executor", { override: "compact_and_downgrade" }),
    ).toMatchObject({
      role: "executor",
      selectedTier: "lightweight",
      model: "lite",
      reason: "compact_and_downgrade",
      fallbackUsed: true,
    });

    expect(
      router.route("summarizer", { override: "compact_and_downgrade" }),
    ).toMatchObject({
      selectedTier: "lightweight",
      reason: "compact_and_downgrade",
    });

    // Planner is not in the downgrade set.
    expect(
      router.route("planner", { override: "compact_and_downgrade" }),
    ).toMatchObject({
      selectedTier: "reasoning",
      reason: "preferred_tier",
      fallbackUsed: false,
    });
  });

  it("returns no_model_configured when every tier is empty", () => {
    const router = createRoleModelRouter({
      tiers: { reasoning: "", fast_coding: "  ", lightweight: "" },
    });
    expect(router.route("scout")).toMatchObject({
      model: "",
      fallbackUsed: true,
      reason: "no_model_configured",
    });
  });

  it("exposes a deep-cloned config snapshot", () => {
    const router = createRoleModelRouter({
      tiers: { reasoning: "r", fast_coding: "c", lightweight: "l" },
    });
    const snap = router.getConfig();
    (snap.tiers.reasoning as { model: string }).model = "mutated";
    expect(router.getConfig().tiers.reasoning.model).toBe("r");
  });
});

describe("DualEngineRoutingPolicy.selectEngine", () => {
  const policy = createDualEngineRoutingPolicy();

  it("always falls back to native-loop when nothing else is healthy", () => {
    const decision = policy.selectEngine(
      { estimatedFileCount: 10, languageCount: 3 },
      [
        { id: "claude-code", available: false },
        { id: "codex-cli", available: false },
        { id: "acp", available: false },
      ],
    );
    expect(decision.engine).toBe(NATIVE_LOOP_ENGINE);
    expect(decision.reason).toBe("native_loop_fallback");
  });

  it("honors an explicit preferred engine when available", () => {
    const decision = policy.selectEngine(
      { preferredEngine: "acp", estimatedFileCount: 1 },
      allHealthy(["native-loop", "claude-code", "codex-cli", "acp"]),
    );
    expect(decision).toMatchObject({
      engine: "acp",
      reason: "preferred_available",
    });
  });

  it("prefers a native CLI for polyglot / multi-file profiles", () => {
    const polyglot = policy.selectEngine(
      { languageCount: 3, estimatedFileCount: 2 },
      allHealthy(["native-loop", "claude-code", "codex-cli"]),
    );
    expect(polyglot.engine).toBe("claude-code");
    expect(polyglot.reason).toBe("polyglot_cli");

    const multiFile = policy.selectEngine(
      { languageCount: 1, estimatedFileCount: 5 },
      allHealthy(["native-loop", "codex-cli"]),
    );
    expect(multiFile.engine).toBe("codex-cli");
    expect(multiFile.reason).toBe("multi_file_cli");
  });

  it("injects native-loop even when omitted from the probe list", () => {
    const decision = policy.selectEngine({}, [
      { id: "claude-code", available: false },
    ]);
    expect(decision.engine).toBe("native-loop");
  });
});

describe("DualEngineRoutingPolicy.decideFailover", () => {
  const policy = new DualEngineRoutingPolicy();

  it("stays on the current engine when healthy and below stall thresholds", () => {
    const decision = policy.decideFailover({
      currentEngine: "claude-code",
      consecutiveDeadEnds: 0,
      rollbackCount: 0,
      availableEngines: allHealthy(["claude-code", "native-loop", "codex-cli"]),
    });
    expect(decision).toMatchObject({
      shouldFailover: false,
      nextEngine: "claude-code",
      reason: "healthy",
    });
    expect(decision.handoffBrief).toContain("failover:healthy");
  });

  it("recommends a healthy standby with a compact handoff brief on dead-end stalls", () => {
    const decision = policy.decideFailover({
      currentEngine: "claude-code",
      consecutiveDeadEnds: 3,
      rollbackCount: 0,
      availableEngines: allHealthy(["claude-code", "codex-cli", "native-loop"], {
        "codex-cli": 0.9,
        "native-loop": 1,
      }),
    });
    expect(decision.shouldFailover).toBe(true);
    expect(decision.reason).toBe("dead_end_stall");
    expect(decision.nextEngine).toBe("codex-cli");
    expect(decision.handoffBrief).toContain("from=claude-code");
    expect(decision.handoffBrief).toContain("to=codex-cli");
    expect(decision.handoffBrief).toContain("deadEnds=3");
    expect(decision.handoffBrief).toContain("preserve:goal");
  });

  it("fails over on rollback pressure and prefers non-native standby", () => {
    const decision = policy.decideFailover({
      currentEngine: "codex-cli",
      consecutiveDeadEnds: 0,
      rollbackCount: 2,
      availableEngines: allHealthy(["codex-cli", "acp", "native-loop"]),
    });
    expect(decision).toMatchObject({
      shouldFailover: true,
      reason: "rollback_pressure",
      nextEngine: "acp",
    });
  });

  it("switches away when the current engine becomes unavailable", () => {
    const decision = policy.decideFailover({
      currentEngine: "claude-code",
      consecutiveDeadEnds: 0,
      rollbackCount: 0,
      availableEngines: [
        { id: "claude-code", available: false },
        { id: "native-loop", available: true },
      ],
    });
    expect(decision).toMatchObject({
      shouldFailover: true,
      nextEngine: "native-loop",
      reason: "current_unavailable",
    });
  });

  it("does not failover when no standby remains", () => {
    const decision = policy.decideFailover({
      currentEngine: "native-loop",
      consecutiveDeadEnds: 5,
      rollbackCount: 5,
      availableEngines: [{ id: "native-loop", available: true }],
    });
    expect(decision).toMatchObject({
      shouldFailover: false,
      nextEngine: "native-loop",
      reason: "no_standby",
    });
  });
});

describe("asDualEngineId", () => {
  it("accepts harness dual-engine ids and rejects others", () => {
    expect(asDualEngineId("native-loop")).toBe("native-loop");
    expect(asDualEngineId("codex-cli")).toBe("codex-cli");
    expect(asDualEngineId("auto")).toBeUndefined();
    expect(asDualEngineId("dag-worktree")).toBeUndefined();
  });
});
