/**
 * Milestone X1-D / X6-D — Heterogeneous Role-Based Model Router +
 * Budget-Aware Dual-Engine Auto-Routing & Failover Policy.
 *
 * Pure, composable helpers for:
 *   1. Mapping agent cognitive roles → model tiers (with pricing + fallbacks)
 *   2. Budget / latency-aware tier selection (fast/low-cost vs strong reasoning)
 *   3. Selecting / failing over among harness engines (`native-loop`,
 *      `claude-code`, `codex-cli`, `acp`) on rate-limit, timeout, or
 *      repeated circuit-breaker trips — tracking `failoverCount` +
 *      `routingDecisions`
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
  /** X6-D: lightweight read-only / discovery surfaces. */
  "read",
  "classify",
  /** X6-D: multi-file architecture / repair loops. */
  "architecture",
  "repair",
] as const;
export type AgentCognitiveRole = (typeof AGENT_COGNITIVE_ROLES)[number];

/** Roles that prefer the fast / low-cost tier under normal budget. */
export const LIGHTWEIGHT_ROUTE_ROLES: ReadonlySet<AgentCognitiveRole> = new Set([
  "scout",
  "summarizer",
  "read",
  "classify",
]);

/** Roles that prefer the strong reasoning tier (architecture / repair / verify). */
export const REASONING_ROUTE_ROLES: ReadonlySet<AgentCognitiveRole> = new Set([
  "planner",
  "root_cause_diagnoser",
  "verifier",
  "architecture",
  "repair",
]);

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
    | "budget_downgrade"
    | "latency_downgrade"
    | "complexity_upgrade"
    | "no_model_configured";
  pricing: ModelTierPricing;
}

export interface RoleModelRouteContext {
  override?: RoleRouteOverride;
  /**
   * Remaining token/USD budget as a 0..1 ratio. When &lt; 0.25, non-critical
   * roles (read/scout/classify/executor/summarizer) downgrade to the cheapest
   * available tier.
   */
  remainingBudgetRatio?: number;
  /**
   * Soft wall-clock latency budget for the next turn (ms). When &lt; 2_000,
   * prefer lightweight/fast_coding over reasoning for roles that are not
   * hard-pinned to reasoning under high complexity.
   */
  latencyBudgetMs?: number;
  /** Estimated source files in scope — multi-file pushes complex roles up. */
  estimatedFileCount?: number;
  /** Explicit complexity hint for budget-aware routing. */
  complexity?: "low" | "medium" | "high";
}

/** Trigger that forces primary → standby engine/provider failover. */
export type ProviderFailoverTrigger =
  | "rate_limit"
  | "timeout"
  | "circuit_breaker";

export interface EngineRoutingDecisionRecord {
  atMs: number;
  kind: "model_tier" | "engine_failover" | "engine_select";
  role?: AgentCognitiveRole;
  from?: string;
  to: string;
  trigger?: ProviderFailoverTrigger | "initial" | "policy";
  reason: string;
  /** Optional opaque model id (never a secret). */
  model?: string;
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
  read: "lightweight",
  classify: "lightweight",
  architecture: "reasoning",
  repair: "reasoning",
};

/** Budget ratio below which non-critical roles force a cheap tier. */
export const BUDGET_PRESSURE_RATIO = 0.25;
/** Latency budget (ms) below which reasoning is avoided when possible. */
export const LATENCY_PRESSURE_MS = 2_000;
/** File-count threshold that upgrades architecture/repair/verifier complexity. */
export const MULTI_FILE_COMPLEXITY_THRESHOLD = 4;
/** Circuit-breaker trip count that forces engine failover. */
export const CIRCUIT_BREAKER_FAILOVER_TRIPS = 2;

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
  "scout",
  "read",
  "classify",
]);

/**
 * Roles that may be latency-downgraded away from reasoning when the wall-clock
 * budget is tight (verifier/architecture/repair stay on reasoning when
 * multi-file / high complexity is signaled).
 */
const LATENCY_FLEXIBLE_ROLES: ReadonlySet<AgentCognitiveRole> = new Set([
  "planner",
  "root_cause_diagnoser",
  "executor",
  "scout",
  "summarizer",
  "read",
  "classify",
]);

/** Ascending cost order for compact-and-downgrade. */
const CHEAPEST_FIRST: readonly ModelCapabilityTier[] = [
  "lightweight",
  "fast_coding",
  "reasoning",
];

/** Prefer fast coding then lightweight under latency pressure. */
const LATENCY_FIRST: readonly ModelCapabilityTier[] = [
  "fast_coding",
  "lightweight",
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

function clampRatio(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(1, Math.max(0, value));
}

function isMultiFileHighComplexity(context: RoleModelRouteContext): boolean {
  const files =
    typeof context.estimatedFileCount === "number" &&
    Number.isFinite(context.estimatedFileCount)
      ? Math.max(0, Math.floor(context.estimatedFileCount))
      : 0;
  return files >= MULTI_FILE_COMPLEXITY_THRESHOLD || context.complexity === "high";
}

/**
 * Deterministic role → model router with pricing metadata, fallback chains,
 * single-model grace, budget/latency-aware downgrades, and failover telemetry.
 */
export class RoleModelRouter {
  private readonly config: RoleModelRouterConfig;
  private readonly enginePolicy: DualEngineRoutingPolicy;
  private readonly _routingDecisions: EngineRoutingDecisionRecord[] = [];
  private _failoverCount = 0;
  private readonly now: () => number;

  constructor(
    config?: RoleModelRouterConfigInput,
    options?: {
      enginePolicy?: DualEngineRoutingPolicy;
      now?: () => number;
    },
  ) {
    this.config = resolveRoleModelRouterConfig(config);
    this.enginePolicy = options?.enginePolicy ?? new DualEngineRoutingPolicy();
    this.now = options?.now ?? (() => Date.now());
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

  /** Cumulative primary→standby engine failovers this router has applied. */
  get failoverCount(): number {
    return this._failoverCount;
  }

  /** Immutable snapshot of model-tier + engine routing decisions. */
  get routingDecisions(): readonly EngineRoutingDecisionRecord[] {
    return this._routingDecisions.map((entry) => ({ ...entry }));
  }

  /** Reset failover / routing telemetry (tests / new task scope). */
  resetRoutingTelemetry(): void {
    this._failoverCount = 0;
    this._routingDecisions.length = 0;
  }

  route(
    role: AgentCognitiveRole,
    context: RoleModelRouteContext = {},
  ): RoleModelRouteDecision {
    const decision = this.computeRoute(role, context);
    this._routingDecisions.push({
      atMs: this.now(),
      kind: "model_tier",
      role: decision.role,
      to: decision.selectedTier,
      trigger: "policy",
      reason: decision.reason,
      model: decision.model,
    });
    return decision;
  }

  /**
   * Select a dual-engine for a task profile and record the decision.
   * Thin wrapper over {@link DualEngineRoutingPolicy.selectEngine}.
   */
  selectEngine(
    taskProfile: DualEngineTaskProfile,
    availableEngines: readonly EngineHealthSnapshot[],
  ): DualEngineSelection {
    const selection = this.enginePolicy.selectEngine(
      taskProfile,
      availableEngines,
    );
    this._routingDecisions.push({
      atMs: this.now(),
      kind: "engine_select",
      to: selection.engine,
      trigger: "initial",
      reason: selection.reason,
    });
    return selection;
  }

  /**
   * Failure-aware engine failover. Automatically fails over from the primary
   * on rate-limit, timeout, or repeated circuit-breaker trips. Increments
   * {@link failoverCount} whenever a failover is recommended.
   */
  failoverEngine(
    input: DualEngineFailoverInput,
  ): DualEngineFailoverDecision {
    const decision = this.enginePolicy.decideFailover(input);
    if (decision.shouldFailover) {
      this._failoverCount += 1;
      this._routingDecisions.push({
        atMs: this.now(),
        kind: "engine_failover",
        from: input.currentEngine,
        to: decision.nextEngine,
        trigger:
          decision.reason === "rate_limit" ||
          decision.reason === "timeout" ||
          decision.reason === "circuit_breaker"
            ? decision.reason
            : "policy",
        reason: decision.reason,
      });
    }
    return decision;
  }

  private computeRoute(
    role: AgentCognitiveRole,
    context: RoleModelRouteContext,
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

    const budgetRatio = clampRatio(context.remainingBudgetRatio);
    if (
      budgetRatio !== undefined &&
      budgetRatio < BUDGET_PRESSURE_RATIO &&
      DOWNGRADE_ROLES.has(role)
    ) {
      const cheap = pickFromChain(this.config.tiers, CHEAPEST_FIRST);
      if (cheap) {
        return {
          role,
          requestedTier: preferred,
          selectedTier: cheap.tier,
          model: cheap.model,
          fallbackUsed: cheap.tier !== preferred,
          reason: "budget_downgrade",
          pricing: clonePricing(cheap.pricing),
        };
      }
    }

    // Multi-file architecture / repair / verifier → strong reasoning tier.
    if (
      REASONING_ROUTE_ROLES.has(role) &&
      isMultiFileHighComplexity(context)
    ) {
      const strong = pickFromChain(this.config.tiers, [
        "reasoning",
        "fast_coding",
        "lightweight",
      ]);
      if (strong) {
        return {
          role,
          requestedTier: preferred,
          selectedTier: strong.tier,
          model: strong.model,
          fallbackUsed: strong.tier !== preferred,
          reason:
            strong.tier === "reasoning" && preferred !== "reasoning"
              ? "complexity_upgrade"
              : strong.tier === preferred
                ? "preferred_tier"
                : "complexity_upgrade",
          pricing: clonePricing(strong.pricing),
        };
      }
    }

    const latencyMs =
      typeof context.latencyBudgetMs === "number" &&
      Number.isFinite(context.latencyBudgetMs)
        ? Math.max(0, Math.floor(context.latencyBudgetMs))
        : undefined;
    if (
      latencyMs !== undefined &&
      latencyMs < LATENCY_PRESSURE_MS &&
      LATENCY_FLEXIBLE_ROLES.has(role) &&
      !isMultiFileHighComplexity(context)
    ) {
      const fast = pickFromChain(this.config.tiers, LATENCY_FIRST);
      if (fast) {
        return {
          role,
          requestedTier: preferred,
          selectedTier: fast.tier,
          model: fast.model,
          fallbackUsed: fast.tier !== preferred,
          reason: "latency_downgrade",
          pricing: clonePricing(fast.pricing),
        };
      }
    }

    // Lightweight read/scout/classify default to fast/low-cost preferred tier.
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
  options?: {
    enginePolicy?: DualEngineRoutingPolicy;
    now?: () => number;
  },
): RoleModelRouter {
  return new RoleModelRouter(config, options);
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
  /** X6-D: primary provider returned HTTP 429 / quota exhausted. */
  rateLimited?: boolean;
  /** X6-D: primary timed out on the latest attempt. */
  timedOut?: boolean;
  /**
   * X6-D: recent circuit-breaker trip count for the primary. Failover when
   * ≥ {@link CIRCUIT_BREAKER_FAILOVER_TRIPS} (default 2).
   */
  circuitBreakerTrips?: number;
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
    | "no_standby"
    | "rate_limit"
    | "timeout"
    | "circuit_breaker";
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
      const trips = Math.max(0, Math.floor(input.circuitBreakerTrips || 0));
      return [
        `failover:${reason}`,
        `from=${input.currentEngine}`,
        `to=${next}`,
        `deadEnds=${deadEnds}`,
        `rollbacks=${rollbacks}`,
        `circuitTrips=${trips}`,
        `rateLimited=${input.rateLimited === true ? 1 : 0}`,
        `timedOut=${input.timedOut === true ? 1 : 0}`,
        "preserve:goal,constraints,touched_files,last_verifier_verdict",
      ].join(";");
    };

    const pickStandby = (): DualEngineId | undefined => {
      if (standbys.length === 0) return undefined;
      // Prefer a healthy non-native standby when available; otherwise native-loop.
      return (
        standbys.find((engine) => engine.id !== NATIVE_LOOP_ENGINE) ??
        standbys[0]!
      ).id;
    };

    const failoverToStandby = (
      reason: DualEngineFailoverDecision["reason"],
    ): DualEngineFailoverDecision => {
      const next = pickStandby();
      if (!next) {
        return {
          shouldFailover: false,
          nextEngine: input.currentEngine,
          handoffBrief: buildBrief("no_standby", input.currentEngine),
          reason: "no_standby",
        };
      }
      return {
        shouldFailover: true,
        nextEngine: next,
        handoffBrief: buildBrief(reason, next),
        reason,
      };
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

    // X6-D hard triggers: rate-limit / timeout / repeated circuit trips.
    if (input.rateLimited === true) {
      return failoverToStandby("rate_limit");
    }
    if (input.timedOut === true) {
      return failoverToStandby("timeout");
    }
    const circuitTrips = Math.max(
      0,
      Math.floor(input.circuitBreakerTrips || 0),
    );
    if (circuitTrips >= CIRCUIT_BREAKER_FAILOVER_TRIPS) {
      return failoverToStandby("circuit_breaker");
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

    return failoverToStandby(stall ? "dead_end_stall" : "rollback_pressure");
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
