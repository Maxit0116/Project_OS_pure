/**
 * Milestone X11-B (#5) — Heterogeneous Role-Routing Cost & Latency Pareto Profiles.
 *
 * Declarative, configurable calibration profiles that map cognitive roles
 * (`scout`, `planner`, `executor`, `verifier`, `critic`) to model capability
 * tiers with deterministic budget accounting and offline telemetry.
 *
 * Profiles:
 *   - `balanced-pareto` — default cost/quality tradeoff
 *   - `quality-first`   — prefer stronger tiers; slower budget burn
 *   - `budget-saver`    — prefer cheaper tiers; aggressive downgrade under pressure
 *
 * Never logs secrets or API keys. 100% offline / deterministic.
 */

import {
  BUDGET_PRESSURE_RATIO,
  DEFAULT_ROLE_PREFERRED_TIERS,
  DEFAULT_TIER_FALLBACK_CHAINS,
  LATENCY_PRESSURE_MS,
  type AgentCognitiveRole,
  type ModelCapabilityTier,
  type ModelTierPricing,
  type RoleModelRouteContext,
  type RoleModelRouteDecision,
  type RoleModelRouterConfig,
  type RoleModelRouterConfigInput,
  resolveRoleModelRouterConfig,
} from "./role-model-router.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export const ROLE_ROUTING_PROFILE_IDS = [
  "balanced-pareto",
  "quality-first",
  "budget-saver",
] as const;
export type RoleRoutingProfileId = (typeof ROLE_ROUTING_PROFILE_IDS)[number];

/** Pareto calibration roles (subset + critic). */
export const PARETO_ROUTE_ROLES = [
  "scout",
  "planner",
  "executor",
  "verifier",
  "critic",
] as const;
export type ParetoRouteRole = (typeof PARETO_ROUTE_ROLES)[number];

export interface RoleRoutingTierTargets {
  /** Soft USD spend target for a single task / episode. */
  usdBudget: number;
  /** Soft wall-clock latency budget for a single task (ms). */
  latencyBudgetMs: number;
  /**
   * Remaining-budget ratio (0..1) below which the profile forces cheaper
   * tiers for pressure-sensitive roles. Defaults to {@link BUDGET_PRESSURE_RATIO}.
   */
  budgetPressureRatio?: number;
  /**
   * Latency budget (ms) below which flexible roles avoid reasoning.
   * Defaults to {@link LATENCY_PRESSURE_MS}.
   */
  latencyPressureMs?: number;
}

export interface RoleRoutingProfile {
  id: RoleRoutingProfileId;
  label: string;
  description: string;
  /** Preferred model tier per Pareto role. */
  rolePreferredTier: Readonly<Record<ParetoRouteRole, ModelCapabilityTier>>;
  /** Roles forced onto the cheapest available tier under budget pressure. */
  budgetPressureRoles: ReadonlySet<ParetoRouteRole>;
  /** Roles that may leave reasoning under tight latency budgets. */
  latencyFlexibleRoles: ReadonlySet<ParetoRouteRole>;
  /** Soft cost / latency targets used by the budget accountant. */
  targets: RoleRoutingTierTargets;
  /**
   * Relative quality weight (higher = prefer stronger tiers when budgets allow).
   * Used only for telemetry / Pareto scoring — never secret.
   */
  qualityWeight: number;
  /** Relative cost weight (higher = prefer cheaper tiers sooner). */
  costWeight: number;
  /** Relative latency weight (higher = prefer faster tiers sooner). */
  latencyWeight: number;
}

export interface RoleRoutingBudgetSnapshot {
  profileId: RoleRoutingProfileId;
  usdSpent: number;
  usdBudget: number;
  remainingBudgetRatio: number;
  estimatedLatencyMs: number;
  latencyBudgetMs: number;
  underBudgetPressure: boolean;
  underLatencyPressure: boolean;
  decisions: number;
}

export interface RoleRoutingProfileDecision extends RoleModelRouteDecision {
  profileId: RoleRoutingProfileId;
  role: AgentCognitiveRole;
  /** Estimated USD cost of this decision (input+output blend). */
  estimatedUsd: number;
  /** Estimated latency contribution (ms) for telemetry. */
  estimatedLatencyMs: number;
  remainingBudgetRatio: number;
  underBudgetPressure: boolean;
  underLatencyPressure: boolean;
}

export interface RoleRoutingProfileRouterOptions {
  /** Model tier slots (same shape as RoleModelRouter). */
  tiers?: RoleModelRouterConfigInput["tiers"];
  /** Soft USD / latency targets override. */
  targets?: Partial<RoleRoutingTierTargets>;
  /** Tokens assumed per route call for USD accounting (default 4k in + 1k out). */
  assumedInputTokens?: number;
  assumedOutputTokens?: number;
  /** Clock for telemetry timestamps (unused currently; reserved). */
  now?: () => number;
}

const DEFAULT_PRICING: Readonly<Record<ModelCapabilityTier, ModelTierPricing>> =
  {
    reasoning: { inputUsdPer1M: 0.55, outputUsdPer1M: 2.19 },
    fast_coding: { inputUsdPer1M: 0.14, outputUsdPer1M: 0.28 },
    lightweight: { inputUsdPer1M: 0.07, outputUsdPer1M: 0.14 },
  };

/** Nominal per-call latency estimates by tier (ms) for offline Pareto scoring. */
const TIER_LATENCY_MS: Readonly<Record<ModelCapabilityTier, number>> = {
  reasoning: 4_500,
  fast_coding: 1_800,
  lightweight: 900,
};

const CHEAPEST_FIRST: readonly ModelCapabilityTier[] = [
  "lightweight",
  "fast_coding",
  "reasoning",
];

const LATENCY_FIRST: readonly ModelCapabilityTier[] = [
  "fast_coding",
  "lightweight",
  "reasoning",
];

function clonePricing(pricing: ModelTierPricing): ModelTierPricing {
  return {
    inputUsdPer1M: pricing.inputUsdPer1M,
    outputUsdPer1M: pricing.outputUsdPer1M,
  };
}

function trimModel(model: string | undefined): string {
  return typeof model === "string" ? model.trim() : "";
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Map Pareto `critic` onto the closest AgentCognitiveRole used by
 * RoleModelRouter (`root_cause_diagnoser` for critique / review).
 */
export function paretoRoleToCognitiveRole(
  role: ParetoRouteRole,
): AgentCognitiveRole {
  if (role === "critic") return "root_cause_diagnoser";
  return role;
}

export const ROLE_ROUTING_PROFILES: Readonly<
  Record<RoleRoutingProfileId, RoleRoutingProfile>
> = {
  "balanced-pareto": {
    id: "balanced-pareto",
    label: "Balanced Pareto",
    description:
      "Default cost/quality frontier: scout lightweight, executor fast_coding, planner/verifier/critic reasoning.",
    rolePreferredTier: {
      scout: "lightweight",
      planner: "reasoning",
      executor: "fast_coding",
      verifier: "reasoning",
      critic: "fast_coding",
    },
    budgetPressureRoles: new Set(["scout", "executor", "critic"]),
    latencyFlexibleRoles: new Set(["scout", "executor", "planner", "critic"]),
    targets: {
      usdBudget: 0.5,
      latencyBudgetMs: 30_000,
      budgetPressureRatio: BUDGET_PRESSURE_RATIO,
      latencyPressureMs: LATENCY_PRESSURE_MS,
    },
    qualityWeight: 1,
    costWeight: 1,
    latencyWeight: 1,
  },
  "quality-first": {
    id: "quality-first",
    label: "Quality First",
    description:
      "Prefer stronger reasoning for planner/verifier/critic; only downgrade under severe budget pressure.",
    rolePreferredTier: {
      scout: "fast_coding",
      planner: "reasoning",
      executor: "reasoning",
      verifier: "reasoning",
      critic: "reasoning",
    },
    budgetPressureRoles: new Set(["scout", "executor"]),
    latencyFlexibleRoles: new Set(["scout", "executor"]),
    targets: {
      usdBudget: 1.25,
      latencyBudgetMs: 60_000,
      budgetPressureRatio: 0.12,
      latencyPressureMs: 1_200,
    },
    qualityWeight: 2.2,
    costWeight: 0.55,
    latencyWeight: 0.7,
  },
  "budget-saver": {
    id: "budget-saver",
    label: "Budget Saver",
    description:
      "Minimize spend: lightweight defaults, early downgrade under mild budget pressure.",
    rolePreferredTier: {
      scout: "lightweight",
      planner: "fast_coding",
      executor: "lightweight",
      verifier: "fast_coding",
      critic: "lightweight",
    },
    budgetPressureRoles: new Set([
      "scout",
      "planner",
      "executor",
      "verifier",
      "critic",
    ]),
    latencyFlexibleRoles: new Set([
      "scout",
      "planner",
      "executor",
      "verifier",
      "critic",
    ]),
    targets: {
      usdBudget: 0.18,
      latencyBudgetMs: 18_000,
      budgetPressureRatio: 0.4,
      latencyPressureMs: 3_500,
    },
    qualityWeight: 0.55,
    costWeight: 2.4,
    latencyWeight: 1.3,
  },
};

export function listRoleRoutingProfiles(): RoleRoutingProfile[] {
  return ROLE_ROUTING_PROFILE_IDS.map((id) => ROLE_ROUTING_PROFILES[id]);
}

export function getRoleRoutingProfile(
  id: RoleRoutingProfileId,
): RoleRoutingProfile {
  const profile = ROLE_ROUTING_PROFILES[id];
  if (!profile) {
    throw new Error(`Unknown role-routing profile: ${String(id)}`);
  }
  return profile;
}

/**
 * Project a Pareto profile onto RoleModelRouterConfig preferred tiers
 * (including non-Pareto roles via defaults + critic→diagnoser mapping).
 */
export function roleRoutingProfileToRouterConfig(
  profileId: RoleRoutingProfileId,
  partial?: RoleModelRouterConfigInput,
): RoleModelRouterConfig {
  const profile = getRoleRoutingProfile(profileId);
  const preferred: Record<AgentCognitiveRole, ModelCapabilityTier> = {
    ...DEFAULT_ROLE_PREFERRED_TIERS,
  };
  for (const role of PARETO_ROUTE_ROLES) {
    const tier = profile.rolePreferredTier[role];
    const cognitive = paretoRoleToCognitiveRole(role);
    preferred[cognitive] = tier;
    if (role !== "critic") {
      preferred[role] = tier;
    }
  }
  // Caller overrides win over profile defaults for any explicitly set roles.
  if (partial?.rolePreferredTier) {
    for (const role of Object.keys(preferred) as AgentCognitiveRole[]) {
      const override = partial.rolePreferredTier[role];
      if (override) preferred[role] = override;
    }
  }

  const resolved = resolveRoleModelRouterConfig({
    ...(partial?.tiers !== undefined ? { tiers: partial.tiers } : {}),
    rolePreferredTier: preferred,
  });
  // Guarantee profile projection is visible even if the shared resolver's
  // include-check rejects a tier string for any reason.
  return {
    tiers: resolved.tiers,
    rolePreferredTier: { ...resolved.rolePreferredTier, ...preferred },
  };
}

function pickFromChain(
  tiers: RoleModelRouterConfig["tiers"],
  chain: readonly ModelCapabilityTier[],
): { tier: ModelCapabilityTier; model: string; pricing: ModelTierPricing } | undefined {
  for (const tier of chain) {
    const slot = tiers[tier];
    const model = trimModel(slot?.model);
    if (model) {
      return { tier, model, pricing: slot.pricing };
    }
  }
  return undefined;
}

function estimateCallUsd(
  pricing: ModelTierPricing,
  inputTokens: number,
  outputTokens: number,
): number {
  return (
    (Math.max(0, inputTokens) / 1_000_000) * pricing.inputUsdPer1M +
    (Math.max(0, outputTokens) / 1_000_000) * pricing.outputUsdPer1M
  );
}

/**
 * Deterministic profile-aware role router with running USD / latency budgets.
 */
export class RoleRoutingProfileRouter {
  readonly profile: RoleRoutingProfile;
  private readonly config: RoleModelRouterConfig;
  private readonly assumedInputTokens: number;
  private readonly assumedOutputTokens: number;
  private readonly targets: RoleRoutingTierTargets;
  private usdSpent = 0;
  private estimatedLatencyMs = 0;
  private readonly _decisions: RoleRoutingProfileDecision[] = [];

  constructor(
    profileId: RoleRoutingProfileId,
    options: RoleRoutingProfileRouterOptions = {},
  ) {
    this.profile = getRoleRoutingProfile(profileId);
    this.config = roleRoutingProfileToRouterConfig(profileId, {
      ...(options.tiers ? { tiers: options.tiers } : {}),
    });
    this.assumedInputTokens = Math.max(
      1,
      Math.floor(options.assumedInputTokens ?? 4_000),
    );
    this.assumedOutputTokens = Math.max(
      1,
      Math.floor(options.assumedOutputTokens ?? 1_000),
    );
    this.targets = {
      usdBudget: options.targets?.usdBudget ?? this.profile.targets.usdBudget,
      latencyBudgetMs:
        options.targets?.latencyBudgetMs ?? this.profile.targets.latencyBudgetMs,
      budgetPressureRatio:
        options.targets?.budgetPressureRatio ??
        this.profile.targets.budgetPressureRatio ??
        BUDGET_PRESSURE_RATIO,
      latencyPressureMs:
        options.targets?.latencyPressureMs ??
        this.profile.targets.latencyPressureMs ??
        LATENCY_PRESSURE_MS,
    };
  }

  getConfig(): Readonly<RoleModelRouterConfig> {
    return this.config;
  }

  getBudgetSnapshot(): RoleRoutingBudgetSnapshot {
    const remainingBudgetRatio = clampRatio(
      1 - this.usdSpent / Math.max(1e-9, this.targets.usdBudget),
    );
    const pressureRatio =
      this.targets.budgetPressureRatio ?? BUDGET_PRESSURE_RATIO;
    const latencyPressure =
      this.targets.latencyPressureMs ?? LATENCY_PRESSURE_MS;
    const remainingLatency =
      this.targets.latencyBudgetMs - this.estimatedLatencyMs;
    return {
      profileId: this.profile.id,
      usdSpent: this.usdSpent,
      usdBudget: this.targets.usdBudget,
      remainingBudgetRatio,
      estimatedLatencyMs: this.estimatedLatencyMs,
      latencyBudgetMs: this.targets.latencyBudgetMs,
      underBudgetPressure: remainingBudgetRatio < pressureRatio,
      underLatencyPressure: remainingLatency < latencyPressure,
      decisions: this._decisions.length,
    };
  }

  get decisions(): readonly RoleRoutingProfileDecision[] {
    return this._decisions.map((d) => ({ ...d }));
  }

  resetBudget(): void {
    this.usdSpent = 0;
    this.estimatedLatencyMs = 0;
    this._decisions.length = 0;
  }

  /**
   * Route a Pareto role under the active profile + remaining budget/latency.
   */
  route(
    role: ParetoRouteRole,
    context: RoleModelRouteContext = {},
  ): RoleRoutingProfileDecision {
    const cognitive = paretoRoleToCognitiveRole(role);
    const preferred = this.profile.rolePreferredTier[role];
    const snapshot = this.getBudgetSnapshot();
    const underBudgetPressure =
      context.remainingBudgetRatio !== undefined
        ? context.remainingBudgetRatio <
          (this.targets.budgetPressureRatio ?? BUDGET_PRESSURE_RATIO)
        : snapshot.underBudgetPressure;
    const latencyBudgetMs =
      context.latencyBudgetMs ??
      Math.max(0, this.targets.latencyBudgetMs - this.estimatedLatencyMs);
    const underLatencyPressure =
      latencyBudgetMs < (this.targets.latencyPressureMs ?? LATENCY_PRESSURE_MS);

    let selectedTier = preferred;
    let reason: RoleModelRouteDecision["reason"] = "preferred_tier";
    let fallbackUsed = false;

    if (
      underBudgetPressure &&
      this.profile.budgetPressureRoles.has(role)
    ) {
      const cheap = pickFromChain(this.config.tiers, CHEAPEST_FIRST);
      if (cheap) {
        selectedTier = cheap.tier;
        reason = "budget_downgrade";
        fallbackUsed = cheap.tier !== preferred;
      }
    } else if (
      underLatencyPressure &&
      this.profile.latencyFlexibleRoles.has(role)
    ) {
      const fast = pickFromChain(this.config.tiers, LATENCY_FIRST);
      if (fast) {
        selectedTier = fast.tier;
        reason = "latency_downgrade";
        fallbackUsed = fast.tier !== preferred;
      }
    }

    const chain =
      this.config.tiers[selectedTier].fallbackChain.length > 0
        ? this.config.tiers[selectedTier].fallbackChain
        : DEFAULT_TIER_FALLBACK_CHAINS[selectedTier];
    const picked =
      pickFromChain(this.config.tiers, [selectedTier, ...chain]) ??
      pickFromChain(this.config.tiers, CHEAPEST_FIRST);

    const model = picked?.model ?? "";
    const pricing = picked
      ? clonePricing(picked.pricing)
      : clonePricing(DEFAULT_PRICING[selectedTier]);
    if (picked) {
      selectedTier = picked.tier;
      if (!model) {
        reason = "no_model_configured";
        fallbackUsed = true;
      } else if (picked.tier !== preferred && reason === "preferred_tier") {
        reason = "tier_fallback";
        fallbackUsed = true;
      }
    } else {
      reason = "no_model_configured";
      fallbackUsed = true;
    }

    const estimatedUsd = estimateCallUsd(
      pricing,
      this.assumedInputTokens,
      this.assumedOutputTokens,
    );
    const estimatedLatencyMs = TIER_LATENCY_MS[selectedTier];
    this.usdSpent += estimatedUsd;
    this.estimatedLatencyMs += estimatedLatencyMs;

    const after = this.getBudgetSnapshot();
    const decision: RoleRoutingProfileDecision = {
      profileId: this.profile.id,
      role: cognitive,
      requestedTier: preferred,
      selectedTier,
      model,
      fallbackUsed,
      reason,
      pricing,
      estimatedUsd,
      estimatedLatencyMs,
      remainingBudgetRatio: after.remainingBudgetRatio,
      underBudgetPressure,
      underLatencyPressure,
    };
    this._decisions.push(decision);
    return { ...decision };
  }

  /**
   * Offline Pareto score for telemetry: higher is better given profile weights.
   * quality ≈ tier rank, cost/latency are penalties normalized by targets.
   */
  scoreDecision(decision: RoleRoutingProfileDecision): number {
    const tierScore =
      decision.selectedTier === "reasoning"
        ? 1
        : decision.selectedTier === "fast_coding"
          ? 0.65
          : 0.35;
    const costPenalty =
      decision.estimatedUsd / Math.max(1e-9, this.targets.usdBudget);
    const latencyPenalty =
      decision.estimatedLatencyMs /
      Math.max(1, this.targets.latencyBudgetMs);
    return (
      this.profile.qualityWeight * tierScore -
      this.profile.costWeight * costPenalty -
      this.profile.latencyWeight * latencyPenalty
    );
  }
}

export function createRoleRoutingProfileRouter(
  profileId: RoleRoutingProfileId,
  options?: RoleRoutingProfileRouterOptions,
): RoleRoutingProfileRouter {
  return new RoleRoutingProfileRouter(profileId, options);
}
