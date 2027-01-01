/**
 * Milestone X11-B (#5) — Heterogeneous role-routing cost/latency Pareto
 * profiles. Offline / deterministic budget accounting telemetry.
 */
import { describe, expect, it } from "vitest";

import {
  PARETO_ROUTE_ROLES,
  ROLE_ROUTING_PROFILE_IDS,
  ROLE_ROUTING_PROFILES,
  createRoleRoutingProfileRouter,
  getRoleRoutingProfile,
  listRoleRoutingProfiles,
  paretoRoleToCognitiveRole,
  roleRoutingProfileToRouterConfig,
} from "../role-routing-profiles.js";

const ALL_TIERS = {
  reasoning: "reasoner-flagship",
  fast_coding: "coder-mid",
  lightweight: "lite-fast",
} as const;

describe("X11-B role-routing Pareto profiles", () => {
  it("exposes the three declarative calibration profiles", () => {
    expect(ROLE_ROUTING_PROFILE_IDS).toEqual([
      "balanced-pareto",
      "quality-first",
      "budget-saver",
    ]);
    expect(listRoleRoutingProfiles()).toHaveLength(3);
    for (const id of ROLE_ROUTING_PROFILE_IDS) {
      const profile = getRoleRoutingProfile(id);
      expect(profile.id).toBe(id);
      expect(profile.rolePreferredTier.scout).toBeTruthy();
      expect(profile.rolePreferredTier.critic).toBeTruthy();
      expect(ROLE_ROUTING_PROFILES[id]).toBe(profile);
    }
  });

  it("maps critic onto a cognitive role and projects preferred tiers", () => {
    expect(paretoRoleToCognitiveRole("critic")).toBe("root_cause_diagnoser");
    expect(paretoRoleToCognitiveRole("planner")).toBe("planner");

    expect(getRoleRoutingProfile("quality-first").rolePreferredTier.executor).toBe(
      "reasoning",
    );
    const cfg = roleRoutingProfileToRouterConfig("quality-first", {
      tiers: ALL_TIERS,
    });
    expect(cfg.tiers.reasoning.model).toBe("reasoner-flagship");
    expect(cfg.rolePreferredTier.planner).toBe("reasoning");
    expect(cfg.rolePreferredTier.executor).toBe("reasoning");
    expect(cfg.rolePreferredTier.root_cause_diagnoser).toBe("reasoning");
  });

  it("balanced-pareto selects preferred tiers in normal mode", () => {
    const router = createRoleRoutingProfileRouter("balanced-pareto", {
      tiers: ALL_TIERS,
      targets: { usdBudget: 5, latencyBudgetMs: 120_000 },
    });

    expect(router.route("scout")).toMatchObject({
      selectedTier: "lightweight",
      model: "lite-fast",
      reason: "preferred_tier",
      fallbackUsed: false,
      underBudgetPressure: false,
    });
    expect(router.route("planner")).toMatchObject({
      selectedTier: "reasoning",
      model: "reasoner-flagship",
      reason: "preferred_tier",
    });
    expect(router.route("executor")).toMatchObject({
      selectedTier: "fast_coding",
      model: "coder-mid",
    });
    expect(router.route("verifier").selectedTier).toBe("reasoning");
    expect(router.route("critic").selectedTier).toBe("fast_coding");

    const snap = router.getBudgetSnapshot();
    expect(snap.decisions).toBe(PARETO_ROUTE_ROLES.length);
    expect(snap.usdSpent).toBeGreaterThan(0);
    expect(snap.remainingBudgetRatio).toBeGreaterThan(0.5);
  });

  it("budget-saver downgrades under budget pressure", () => {
    const router = createRoleRoutingProfileRouter("budget-saver", {
      tiers: ALL_TIERS,
      // Tiny budget → first call already burns past pressure ratio.
      targets: { usdBudget: 0.00001, latencyBudgetMs: 60_000 },
      assumedInputTokens: 50_000,
      assumedOutputTokens: 20_000,
    });

    // First call spends heavily relative to tiny budget.
    router.route("planner");
    const after = router.getBudgetSnapshot();
    expect(after.underBudgetPressure).toBe(true);

    const scout = router.route("scout");
    expect(scout.underBudgetPressure).toBe(true);
    expect(scout.reason).toBe("budget_downgrade");
    expect(scout.selectedTier).toBe("lightweight");

    const verifier = router.route("verifier");
    expect(verifier.reason).toBe("budget_downgrade");
    expect(verifier.selectedTier).toBe("lightweight");
  });

  it("quality-first keeps reasoning until severe pressure; scores Pareto frontier", () => {
    const router = createRoleRoutingProfileRouter("quality-first", {
      tiers: ALL_TIERS,
      targets: { usdBudget: 10, latencyBudgetMs: 120_000 },
    });

    const planner = router.route("planner");
    const executor = router.route("executor");
    const critic = router.route("critic");
    expect(planner.selectedTier).toBe("reasoning");
    expect(executor.selectedTier).toBe("reasoning");
    expect(critic.selectedTier).toBe("reasoning");
    expect(router.scoreDecision(planner)).toBeGreaterThan(
      router.scoreDecision({
        ...planner,
        selectedTier: "lightweight",
        estimatedUsd: planner.estimatedUsd * 0.2,
        estimatedLatencyMs: 900,
      }),
    );

    // Force budget pressure with tiny remaining ratio override.
    const downgraded = router.route("scout", { remainingBudgetRatio: 0.05 });
    expect(downgraded.reason).toBe("budget_downgrade");
    expect(downgraded.selectedTier).toBe("lightweight");
  });

  it("latency pressure prefers fast_coding/lightweight for flexible roles", () => {
    const router = createRoleRoutingProfileRouter("balanced-pareto", {
      tiers: ALL_TIERS,
      targets: {
        usdBudget: 5,
        latencyBudgetMs: 30_000,
        latencyPressureMs: 2_000,
      },
    });

    const planner = router.route("planner", { latencyBudgetMs: 500 });
    expect(planner.underLatencyPressure).toBe(true);
    expect(planner.reason).toBe("latency_downgrade");
    expect(["fast_coding", "lightweight"]).toContain(planner.selectedTier);

    // Verifier is not latency-flexible on balanced-pareto.
    const verifier = router.route("verifier", { latencyBudgetMs: 500 });
    expect(verifier.selectedTier).toBe("reasoning");
    expect(verifier.reason).toBe("preferred_tier");
  });

  it("resetBudget clears telemetry accounting", () => {
    const router = createRoleRoutingProfileRouter("balanced-pareto", {
      tiers: ALL_TIERS,
    });
    router.route("executor");
    expect(router.getBudgetSnapshot().decisions).toBe(1);
    router.resetBudget();
    expect(router.getBudgetSnapshot()).toMatchObject({
      decisions: 0,
      usdSpent: 0,
      estimatedLatencyMs: 0,
      remainingBudgetRatio: 1,
    });
  });
});
