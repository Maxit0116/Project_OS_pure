/**
 * Milestone X1-D — Heterogeneous Role-Based Model Router +
 * Smart Dual-Engine Auto-Routing & Failover Policy.
 *
 * Pure, composable helpers for:
 *   1. Mapping agent cognitive roles → model tiers (with pricing + fallbacks)
 *   2. Selecting / failing over among harness engines (`native-loop`,
 *      `claude-code`, `codex-cli`, `acp`)
 *
 * Graceful single-model fallback: when only one provider/model is configured
 * (e.g. DeepSeek-only eval environments), every role routes to that model
 * without throwing, while recording `fallbackUsed` + `role` telemetry.
 *
 * Never logs secrets or API keys.
 */

import type { HarnessEngineId, ResolvedHarnessEngineId } from "./engine-dispatcher.js";

// ---------------------------------------------------------------------------
// Cognitive roles & model tiers
// ---------------------------------------------------------------------------

/** Explicit agent cognitive roles for heterogeneous routing. */
export const AGENT_COGNITIVE_ROLES = [
  "planner",
  "root_cause_diagnoser",
  "verifier",
  "executor",
  "scout",
  "summarizer",
] as const;
export type AgentCognitiveRole = (typeof AGENT_COGNITIVE_ROLES)[number];

/** Configured model capability tiers. */
export const MODEL_CAPABILITY_TIERS = [
  "reasoning",
  "fast_coding",
  "lightweight",
] as const;
export type ModelCapabilityTier = (typeof MODEL_CAPABILITY_TIERS)[number];

/**
 * Budget / compaction override that forces executor/summarizer onto the
 * cheapest available tier.
 */
export type RoleRouteOverride = "compact_and_downgrade" | "none";

export interface ModelTierPricing {
  /** USD per 1M input tokens (informational telemetry only). */
  inputUsdPer1M: number;
  /** USD per 1M output tokens (informational telemetry only). */
  outputUsdPer1M: number;
}

export interface ModelTierSlot {
  tier: ModelCapabilityTier;
  /** Opaque model id — never a secret. Empty / whitespace = unavailable. */
  model: string;
  pricing: ModelTierPricing;
  /**
   * Ordered fallback tier chain when this tier's model is unset.
   * Always terminates at a cheaper or peer tier; never loops.
   */
  fallbackChain: readonly ModelCapabilityTier[];
}

export interface RoleModelRouterConfig {
  tiers: Readonly<Record<ModelCapabilityTier, ModelTierSlot>>;
  /** Preferred tier per cognitive role. */
  rolePreferredTier: Readonly<Record<AgentCognitiveRole, ModelCapabilityTier>>;
}

export interface RoleModelRouteDecision {
  role: AgentCognitiveRole;
  requestedTier: ModelCapabilityTier;
  selectedTier: ModelCapabilityTier;
  model: string;
  /** True when the preferred tier was unavailable or budget override applied. */
  fallbackUsed: boolean;
  reason:
    | "preferred_tier"
    | "tier_fallback"
    | "single_model_fallback"
    | "compact_and_downgrade"
    | "no_model_configured";
  pricing: ModelTierPricing;
}

export interface RoleModelRouteContext {
  override?: RoleRouteOverride;
}

const ZERO_PRICING: ModelTierPricing = {
  inputUsdPer1M: 0,
  outputUsdPer1M: 0,
};

const DEFAULT_PRICING: Readonly<Record<ModelCapabilityTier, ModelTierPricing>> =
  {
    reasoning: { inputUsdPer1M: 0.55, outputUsdPer1M: 2.19 },
    fast_coding: { inputUsdPer1M: 0.14, outputUsdPer1M: 0.28 },
    lightweight: { inputUsdPer1M: 0.07, outputUsdPer1M: 0.14 },
  };

export const DEFAULT_ROLE_PREFERRED_TIERS: Readonly<
  Record<AgentCognitiveRole, ModelCapabilityTier>
> = {
  planner: "reasoning",
  root_cause_diagnoser: "reasoning",
  verifier: "reasoning",
  executor: "fast_coding",
  scout: "lightweight",
  summarizer: "lightweight",
};

export const DEFAULT_TIER_FALLBACK_CHAINS: Readonly<
  Record<ModelCapabilityTier, readonly ModelCapabilityTier[]>
> = {
  reasoning: ["reasoning", "fast_coding", "lightweight"],
  fast_coding: ["fast_coding", "lightweight", "reasoning"],
  lightweight: ["lightweight", "fast_coding", "reasoning"],
};

/** Roles forced onto the cheapest available tier under budget pressure. */
const DOWNGRADE_ROLES: ReadonlySet<AgentCognitiveRole> = new Set([
  "executor",
  "summarizer",
]);

/** Ascending cost order for compact-and-downgrade. */
const CHEAPEST_FIRST: readonly ModelCapabilityTier[] = [
  "lightweight",
  "fast_coding",
  "reasoning",
];

function trimModel(model: string | undefined): string {
  return typeof model === "string" ? model.trim() : "";
}

function clonePricing(pricing: ModelTierPricing): ModelTierPricing {
  return {
    inputUsdPer1M: pricing.inputUsdPer1M,
    outputUsdPer1M: pricing.outputUsdPer1M,
  };
}

export type RoleModelRouterConfigInput = {
  tiers?: Partial<
    Record<ModelCapabilityTier, Partial<ModelTierSlot> | string>
  >;
  rolePreferredTier?: Partial<Record<AgentCognitiveRole, ModelCapabilityTier>>;
};

function resolveTierSlot(
  tier: ModelCapabilityTier,
  partial?: Partial<ModelTierSlot>,
): ModelTierSlot {
  const fallbackChain =
    partial?.fallbackChain && partial.fallbackChain.length > 0
      ? [...partial.fallbackChain]
      : [...DEFAULT_TIER_FALLBACK_CHAINS[tier]];
  return {
    tier,
    model: trimModel(partial?.model),
    pricing: partial?.pricing
      ? clonePricing(partial.pricing)
      : clonePricing(DEFAULT_PRICING[tier]),
    fallbackChain,
  };
}

export function resolveRoleModelRouterConfig(
  partial?: RoleModelRouterConfigInput,
): RoleModelRouterConfig {
  const tiers = {} as Record<ModelCapabilityTier, ModelTierSlot>;
  for (const tier of MODEL_CAPABILITY_TIERS) {
    const raw = partial?.tiers?.[tier];
    if (typeof raw === "string") {
      tiers[tier] = resolveTierSlot(tier, { model: raw });
    } else {
      tiers[tier] = resolveTierSlot(tier, raw);
    }
  }

  const rolePreferredTier = {
    ...DEFAULT_ROLE_PREFERRED_TIERS,
  } as Record<AgentCognitiveRole, ModelCapabilityTier>;
  if (partial?.rolePreferredTier) {
    for (const role of AGENT_COGNITIVE_ROLES) {
      const override = partial.rolePreferredTier[role];
      if (override && MODEL_CAPABILITY_TIERS.includes(override)) {
        rolePreferredTier[role] = override;
      }
    }
  }

  return { tiers, rolePreferredTier };
}

function configuredModels(
  tiers: Readonly<Record<ModelCapabilityTier, ModelTierSlot>>,
): Array<{ tier: ModelCapabilityTier; model: string; pricing: ModelTierPricing }> {
  const out: Array<{
    tier: ModelCapabilityTier;
    model: string;
    pricing: ModelTierPricing;
  }> = [];
  const seen = new Set<string>();
  for (const tier of MODEL_CAPABILITY_TIERS) {
    const slot = tiers[tier];
    const model = trimModel(slot.model);
    if (!model) continue;
    if (seen.has(model)) continue;
    seen.add(model);
    out.push({ tier, model, pricing: slot.pricing });
  }
  return out;
}

function pickFromChain(
  tiers: Readonly<Record<ModelCapabilityTier, ModelTierSlot>>,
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

/**
 * Deterministic role → model router with pricing metadata, fallback chains,
 * single-model grace, and budget downgrade overrides.
 */
export class RoleModelRouter {
  private readonly config: RoleModelRouterConfig;

  constructor(config?: RoleModelRouterConfigInput) {
    this.config = resolveRoleModelRouterConfig(config);
  }

  getConfig(): Readonly<RoleModelRouterConfig> {
    return {
      tiers: {
        reasoning: { ...this.config.tiers.reasoning, pricing: clonePricing(this.config.tiers.reasoning.pricing), fallbackChain: [...this.config.tiers.reasoning.fallbackChain] },
        fast_coding: { ...this.config.tiers.fast_coding, pricing: clonePricing(this.config.tiers.fast_coding.pricing), fallbackChain: [...this.config.tiers.fast_coding.fallbackChain] },
        lightweight: { ...this.config.tiers.lightweight, pricing: clonePricing(this.config.tiers.lightweight.pricing), fallbackChain: [...this.config.tiers.lightweight.fallbackChain] },
      },
      rolePreferredTier: { ...this.config.rolePreferredTier },
    };
  }

  /** Distinct configured model ids (empty string slots ignored). */
  availableModels(): string[] {
    return configuredModels(this.config.tiers).map((entry) => entry.model);
  }

  route(
    role: AgentCognitiveRole,
    context: RoleModelRouteContext = {},
  ): RoleModelRouteDecision {
    const available = configuredModels(this.config.tiers);
    const preferred = this.config.rolePreferredTier[role];
    const override = context.override ?? "none";

    if (available.length === 0) {
      return {
        role,
        requestedTier: preferred,
        selectedTier: preferred,
        model: "",
        fallbackUsed: true,
        reason: "no_model_configured",
        pricing: clonePricing(ZERO_PRICING),
      };
    }

    // DeepSeek-only / single-provider eval environments: every role maps to
    // the sole available model without failing.
    if (available.length === 1) {
      const sole = available[0]!;
      return {
        role,
        requestedTier: preferred,
        selectedTier: sole.tier,
        model: sole.model,
        fallbackUsed: sole.tier !== preferred,
        reason: "single_model_fallback",
        pricing: clonePricing(sole.pricing),
      };
    }

    if (override === "compact_and_downgrade" && DOWNGRADE_ROLES.has(role)) {
      const cheap = pickFromChain(this.config.tiers, CHEAPEST_FIRST);
      if (cheap) {
        return {
          role,
          requestedTier: preferred,
          selectedTier: cheap.tier,
          model: cheap.model,
          fallbackUsed: cheap.tier !== preferred,
          reason: "compact_and_downgrade",
          pricing: clonePricing(cheap.pricing),
        };
      }
    }

    const preferredSlot = this.config.tiers[preferred];
    const preferredModel = trimModel(preferredSlot.model);
    if (preferredModel) {
      return {
        role,
        requestedTier: preferred,
        selectedTier: preferred,
        model: preferredModel,
        fallbackUsed: false,
        reason: "preferred_tier",
        pricing: clonePricing(preferredSlot.pricing),
      };
    }

    const chain = preferredSlot.fallbackChain.length
      ? preferredSlot.fallbackChain
      : DEFAULT_TIER_FALLBACK_CHAINS[preferred];
    const fallback = pickFromChain(this.config.tiers, chain);
    if (fallback) {
      return {
        role,
        requestedTier: preferred,
        selectedTier: fallback.tier,
        model: fallback.model,
        fallbackUsed: true,
        reason: "tier_fallback",
        pricing: clonePricing(fallback.pricing),
      };
    }

    // Last resort: any configured model.
    const any = available[0]!;
    return {
      role,
      requestedTier: preferred,
      selectedTier: any.tier,
      model: any.model,
      fallbackUsed: true,
      reason: "tier_fallback",
      pricing: clonePricing(any.pricing),
    };
  }
}

export function createRoleModelRouter(
  config?: RoleModelRouterConfigInput,
): RoleModelRouter {
  return new RoleModelRouter(config);
}

// ---------------------------------------------------------------------------
// Dual-engine auto-routing & failover
// ---------------------------------------------------------------------------

/** Engines DualEngineRoutingPolicy understands (matches harness dispatcher). */
export type DualEngineId = Extract<
  ResolvedHarnessEngineId,
  "native-loop" | "claude-code" | "codex-cli" | "acp"
>;

export const DUAL_ENGINE_IDS: readonly DualEngineId[] = [
  "native-loop",
  "claude-code",
  "codex-cli",
  "acp",
] as const;

export const NATIVE_LOOP_ENGINE: DualEngineId = "native-loop";

export interface EngineHealthSnapshot {
  id: DualEngineId;
  available: boolean;
  /** Soft health 0..1 (1 = fully healthy). Missing → treat as 1 when available. */
  health?: number;
}

export interface DualEngineTaskProfile {
  /** Distinct programming languages touched / expected. */
  languageCount?: number;
  /** Estimated number of source files in scope. */
  estimatedFileCount?: number;
  /** Prefer multi-engine CLI when true. */
  prefersNativeCli?: boolean;
  /** Explicit preferred engine (honored when available). */
  preferredEngine?: DualEngineId;
}

export interface DualEngineSelection {
  engine: DualEngineId;
  reason:
    | "preferred_available"
    | "multi_file_cli"
    | "polyglot_cli"
    | "healthiest_standby"
    | "native_loop_fallback"
    | "only_available";
  considered: DualEngineId[];
}

export interface DualEngineFailoverInput {
  currentEngine: DualEngineId;
  consecutiveDeadEnds: number;
  rollbackCount: number;
  availableEngines: readonly EngineHealthSnapshot[];
  /** Dead-end threshold before recommending failover. Default 2. */
  deadEndThreshold?: number;
  /** Rollback threshold before recommending failover. Default 2. */
  rollbackThreshold?: number;
}

export interface DualEngineFailoverDecision {
  shouldFailover: boolean;
  nextEngine: DualEngineId;
  handoffBrief: string;
  reason:
    | "healthy"
    | "dead_end_stall"
    | "rollback_pressure"
    | "current_unavailable"
    | "no_standby";
}

function isDualEngineId(value: string): value is DualEngineId {
  return (DUAL_ENGINE_IDS as readonly string[]).includes(value);
}

function normalizeAvailable(
  engines: readonly EngineHealthSnapshot[],
): EngineHealthSnapshot[] {
  const byId = new Map<DualEngineId, EngineHealthSnapshot>();
  for (const engine of engines) {
    if (!isDualEngineId(engine.id)) continue;
    const snapshot: EngineHealthSnapshot = {
      id: engine.id,
      available: engine.available === true,
    };
    if (typeof engine.health === "number" && Number.isFinite(engine.health)) {
      snapshot.health = Math.min(1, Math.max(0, engine.health));
    }
    byId.set(engine.id, snapshot);
  }
  // native-loop is always a soft fallback even if omitted from the probe list.
  if (!byId.has(NATIVE_LOOP_ENGINE)) {
    byId.set(NATIVE_LOOP_ENGINE, {
      id: NATIVE_LOOP_ENGINE,
      available: true,
      health: 1,
    });
  }
  return [...byId.values()];
}

function healthyEngines(
  engines: readonly EngineHealthSnapshot[],
): EngineHealthSnapshot[] {
  return normalizeAvailable(engines)
    .filter((engine) => engine.available)
    .sort((a, b) => {
      const ha = a.health ?? 1;
      const hb = b.health ?? 1;
      return hb - ha || a.id.localeCompare(b.id);
    });
}

function scoreCliAffinity(profile: DualEngineTaskProfile): number {
  const languages =
    typeof profile.languageCount === "number" &&
    Number.isFinite(profile.languageCount)
      ? Math.max(0, Math.floor(profile.languageCount))
      : 0;
  const files =
    typeof profile.estimatedFileCount === "number" &&
    Number.isFinite(profile.estimatedFileCount)
      ? Math.max(0, Math.floor(profile.estimatedFileCount))
      : 0;
  let score = 0;
  if (languages >= 2) score += 2;
  if (files >= 4) score += 2;
  else if (files >= 2) score += 1;
  if (profile.prefersNativeCli === true) score += 2;
  return score;
}

const CLI_PREFERENCE_ORDER: readonly DualEngineId[] = [
  "claude-code",
  "codex-cli",
  "acp",
  "native-loop",
];

function pickPreferredCli(
  healthy: readonly EngineHealthSnapshot[],
): DualEngineId | undefined {
  const available = new Set(
    healthy.map((engine) => engine.id).filter((id) => id !== NATIVE_LOOP_ENGINE),
  );
  for (const id of CLI_PREFERENCE_ORDER) {
    if (id === NATIVE_LOOP_ENGINE) continue;
    if (available.has(id)) return id;
  }
  return undefined;
}

/**
 * Pure dual-engine routing policy compatible with harness engine ids.
 * Always falls back cleanly to `native-loop`.
 */
export class DualEngineRoutingPolicy {
  selectEngine(
    taskProfile: DualEngineTaskProfile,
    availableEngines: readonly EngineHealthSnapshot[],
  ): DualEngineSelection {
    const healthy = healthyEngines(availableEngines);
    const considered = healthy.map((engine) => engine.id);

    if (healthy.length === 0) {
      return {
        engine: NATIVE_LOOP_ENGINE,
        reason: "native_loop_fallback",
        considered: [NATIVE_LOOP_ENGINE],
      };
    }

    if (healthy.length === 1) {
      const only = healthy[0]!;
      return {
        engine: only.id,
        reason:
          only.id === NATIVE_LOOP_ENGINE
            ? "native_loop_fallback"
            : "only_available",
        considered,
      };
    }

    const preferred = taskProfile.preferredEngine;
    if (preferred && healthy.some((engine) => engine.id === preferred)) {
      return {
        engine: preferred,
        reason: "preferred_available",
        considered,
      };
    }

    const affinity = scoreCliAffinity(taskProfile);
    const languages =
      typeof taskProfile.languageCount === "number"
        ? taskProfile.languageCount
        : 0;
    const files =
      typeof taskProfile.estimatedFileCount === "number"
        ? taskProfile.estimatedFileCount
        : 0;

    if (affinity > 0) {
      const cli = pickPreferredCli(healthy);
      if (cli) {
        return {
          engine: cli,
          reason:
            languages >= 2
              ? "polyglot_cli"
              : files >= 2
                ? "multi_file_cli"
                : "healthiest_standby",
          considered,
        };
      }
    }

    const best = healthy[0]!;
    if (best.id === NATIVE_LOOP_ENGINE) {
      const cli = pickPreferredCli(healthy);
      if (cli) {
        return {
          engine: cli,
          reason: "healthiest_standby",
          considered,
        };
      }
    }

    return {
      engine: best.id,
      reason:
        best.id === NATIVE_LOOP_ENGINE
          ? "native_loop_fallback"
          : "healthiest_standby",
      considered,
    };
  }

  decideFailover(
    input: DualEngineFailoverInput,
  ): DualEngineFailoverDecision {
    const deadEndThreshold =
      typeof input.deadEndThreshold === "number" &&
      Number.isFinite(input.deadEndThreshold) &&
      input.deadEndThreshold >= 1
        ? Math.floor(input.deadEndThreshold)
        : 2;
    const rollbackThreshold =
      typeof input.rollbackThreshold === "number" &&
      Number.isFinite(input.rollbackThreshold) &&
      input.rollbackThreshold >= 1
        ? Math.floor(input.rollbackThreshold)
        : 2;

    const healthy = healthyEngines(input.availableEngines);
    const currentHealthy = healthy.find(
      (engine) => engine.id === input.currentEngine,
    );

    const standbys = healthy.filter(
      (engine) => engine.id !== input.currentEngine,
    );

    const buildBrief = (
      reason: DualEngineFailoverDecision["reason"],
      next: DualEngineId,
    ): string => {
      const deadEnds = Math.max(0, Math.floor(input.consecutiveDeadEnds || 0));
      const rollbacks = Math.max(0, Math.floor(input.rollbackCount || 0));
      return [
        `failover:${reason}`,
        `from=${input.currentEngine}`,
        `to=${next}`,
        `deadEnds=${deadEnds}`,
        `rollbacks=${rollbacks}`,
        "preserve:goal,constraints,touched_files,last_verifier_verdict",
      ].join(";");
    };

    if (!currentHealthy) {
      const next = standbys[0]?.id ?? NATIVE_LOOP_ENGINE;
      if (standbys.length === 0 && next === input.currentEngine) {
        return {
          shouldFailover: false,
          nextEngine: NATIVE_LOOP_ENGINE,
          handoffBrief: buildBrief("no_standby", NATIVE_LOOP_ENGINE),
          reason: "no_standby",
        };
      }
      return {
        shouldFailover: true,
        nextEngine: next,
        handoffBrief: buildBrief("current_unavailable", next),
        reason: "current_unavailable",
      };
    }

    const deadEnds = Math.max(0, Math.floor(input.consecutiveDeadEnds || 0));
    const rollbacks = Math.max(0, Math.floor(input.rollbackCount || 0));
    const stall = deadEnds >= deadEndThreshold;
    const pressure = rollbacks >= rollbackThreshold;

    if (!stall && !pressure) {
      return {
        shouldFailover: false,
        nextEngine: input.currentEngine,
        handoffBrief: buildBrief("healthy", input.currentEngine),
        reason: "healthy",
      };
    }

    if (standbys.length === 0) {
      return {
        shouldFailover: false,
        nextEngine: input.currentEngine,
        handoffBrief: buildBrief("no_standby", input.currentEngine),
        reason: "no_standby",
      };
    }

    // Prefer a healthy non-native standby when available; otherwise native-loop.
    const preferredStandby =
      standbys.find((engine) => engine.id !== NATIVE_LOOP_ENGINE) ??
      standbys[0]!;
    const reason: DualEngineFailoverDecision["reason"] = stall
      ? "dead_end_stall"
      : "rollback_pressure";

    return {
      shouldFailover: true,
      nextEngine: preferredStandby.id,
      handoffBrief: buildBrief(reason, preferredStandby.id),
      reason,
    };
  }
}

export function createDualEngineRoutingPolicy(): DualEngineRoutingPolicy {
  return new DualEngineRoutingPolicy();
}

/** Type guard helper for callers that hold a wider {@link HarnessEngineId}. */
export function asDualEngineId(
  engine: HarnessEngineId | ResolvedHarnessEngineId | string,
): DualEngineId | undefined {
  if (isDualEngineId(engine)) return engine;
  return undefined;
}
