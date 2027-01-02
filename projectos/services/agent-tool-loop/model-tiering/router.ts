/**
 * AG-12 Task-Phase Model Tiering Router.
 *
 * Selects model id + effort/budget by coding phase (planner / coder /
 * summarizer / verifier) with provider-agnostic capability-tier mapping and
 * automatic fallback to the primary model.
 */

import type {
  ModelCapabilityTier,
  ModelEffort,
  ModelPhase,
  ModelPhaseRoleConfig,
  ModelProviderFamily,
  ModelTierRouteRequest,
  ModelTierRouterConfig,
  ModelTierSelection,
  ProviderModelMap,
} from "./types.js";

/** Sensible default capability tier per coding phase. */
export const DEFAULT_PHASE_TIERS: Readonly<Record<ModelPhase, ModelCapabilityTier>> = {
  planner: "deep",
  coder: "balanced",
  summarizer: "fast",
  verifier: "balanced",
};

/** Sensible default thinking effort per coding phase. */
export const DEFAULT_PHASE_EFFORT: Readonly<Record<ModelPhase, ModelEffort>> = {
  planner: "high",
  coder: "medium",
  summarizer: "low",
  verifier: "medium",
};

/**
 * Built-in provider → capability-tier → model id map.
 * Callers override via `providerModels`; unknowns fall back to primaryModelId.
 */
export const DEFAULT_PROVIDER_MODELS: Readonly<ProviderModelMap> = {
  anthropic: {
    fast: "claude-haiku-4-5",
    balanced: "claude-sonnet-4-5",
    deep: "claude-opus-4-5",
  },
  openai: {
    fast: "gpt-4.1-mini",
    balanced: "gpt-4.1",
    deep: "o3",
  },
  auto: {
    fast: "auto-fast",
    balanced: "auto-balanced",
    deep: "auto-deep",
  },
};

const LOWER_COST_TIER: Record<ModelCapabilityTier, ModelCapabilityTier> = {
  deep: "balanced",
  balanced: "fast",
  fast: "fast",
};

export function mergeModelTierRouterConfig(
  partial: ModelTierRouterConfig,
): Required<
  Pick<
    ModelTierRouterConfig,
    | "primaryModelId"
    | "primaryProvider"
    | "defaultEffort"
    | "fallbackToPrimaryOnError"
  >
> &
  ModelTierRouterConfig {
  return {
    ...partial,
    primaryModelId: partial.primaryModelId,
    primaryProvider: partial.primaryProvider ?? "auto",
    defaultEffort: partial.defaultEffort ?? "medium",
    fallbackToPrimaryOnError: partial.fallbackToPrimaryOnError !== false,
  };
}

function resolveProviderModels(
  config: ModelTierRouterConfig,
): ProviderModelMap {
  return {
    anthropic: {
      ...DEFAULT_PROVIDER_MODELS.anthropic,
      ...config.providerModels?.anthropic,
    },
    openai: {
      ...DEFAULT_PROVIDER_MODELS.openai,
      ...config.providerModels?.openai,
    },
    auto: {
      ...DEFAULT_PROVIDER_MODELS.auto,
      ...config.providerModels?.auto,
    },
  };
}

function resolvePhaseTier(
  config: ModelTierRouterConfig,
): Record<ModelPhase, ModelCapabilityTier> {
  return {
    ...DEFAULT_PHASE_TIERS,
    ...config.phaseTiers,
  };
}

function resolveRole(
  config: ModelTierRouterConfig,
  phase: ModelPhase,
): ModelPhaseRoleConfig {
  return config.roles?.[phase] ?? {};
}

function lookupMappedModel(
  providerModels: ProviderModelMap,
  provider: ModelProviderFamily,
  tier: ModelCapabilityTier,
): string | undefined {
  const mapped = providerModels[provider]?.[tier];
  if (typeof mapped !== "string") return undefined;
  const trimmed = mapped.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export class ModelTierRouter {
  private readonly config: ReturnType<typeof mergeModelTierRouterConfig>;
  private readonly providerModels: ProviderModelMap;
  private readonly phaseTiers: Record<ModelPhase, ModelCapabilityTier>;

  constructor(config: ModelTierRouterConfig) {
    if (!config.primaryModelId?.trim()) {
      throw new Error("ModelTierRouter requires a non-empty primaryModelId");
    }
    this.config = mergeModelTierRouterConfig(config);
    this.providerModels = resolveProviderModels(this.config);
    this.phaseTiers = resolvePhaseTier(this.config);
  }

  getConfig(): Readonly<ModelTierRouterConfig> {
    return this.config;
  }

  getPrimaryModelId(): string {
    return this.config.primaryModelId;
  }

  /**
   * Select model tier + effort for a coding phase.
   * Never throws for unknown phases — callers must pass a ModelPhase.
   */
  route(request: ModelTierRouteRequest): ModelTierSelection {
    if (request.forceFallback) {
      return this.primarySelection(
        request.phase,
        request.fallbackReason ?? "forced_fallback",
      );
    }

    const role = resolveRole(this.config, request.phase);
    const provider: ModelProviderFamily =
      role.provider ?? this.config.primaryProvider ?? "auto";

    let tier: ModelCapabilityTier =
      role.tier ?? this.phaseTiers[request.phase] ?? "balanced";
    if (request.preferLowerCost) {
      tier = LOWER_COST_TIER[tier];
    }

    const effort: ModelEffort =
      role.effort ??
      DEFAULT_PHASE_EFFORT[request.phase] ??
      this.config.defaultEffort ??
      "medium";

    const mapped = lookupMappedModel(this.providerModels, provider, tier);
    const modelId = role.modelId?.trim() || mapped || this.config.primaryModelId;
    const usedFallback =
      !role.modelId?.trim() && !mapped && modelId === this.config.primaryModelId;

    const selection: ModelTierSelection = {
      phase: request.phase,
      modelId,
      provider,
      tier,
      effort,
      usedFallback,
      ...(usedFallback
        ? { fallbackReason: "missing_provider_mapping" }
        : {}),
      ...(role.maxOutputTokens !== undefined
        ? { maxOutputTokens: role.maxOutputTokens }
        : this.config.defaultMaxOutputTokens !== undefined
          ? { maxOutputTokens: this.config.defaultMaxOutputTokens }
          : {}),
    };
    return selection;
  }

  /**
   * Return a primary-model selection (used after rate-limit / provider error).
   */
  fallbackToPrimary(
    phase: ModelPhase,
    reason: string,
  ): ModelTierSelection {
    return this.primarySelection(phase, reason);
  }

  /**
   * Whether automatic fallback is enabled for this router.
   */
  shouldFallbackOnError(): boolean {
    return this.config.fallbackToPrimaryOnError !== false;
  }

  private primarySelection(
    phase: ModelPhase,
    reason: string,
  ): ModelTierSelection {
    const role = resolveRole(this.config, phase);
    const effort: ModelEffort =
      role.effort ??
      DEFAULT_PHASE_EFFORT[phase] ??
      this.config.defaultEffort ??
      "medium";
    return {
      phase,
      modelId: this.config.primaryModelId,
      provider: this.config.primaryProvider ?? "auto",
      tier: this.phaseTiers[phase] ?? "balanced",
      effort,
      usedFallback: true,
      fallbackReason: reason,
      ...(role.maxOutputTokens !== undefined
        ? { maxOutputTokens: role.maxOutputTokens }
        : this.config.defaultMaxOutputTokens !== undefined
          ? { maxOutputTokens: this.config.defaultMaxOutputTokens }
          : {}),
    };
  }
}

export function createModelTierRouter(
  config: ModelTierRouterConfig,
): ModelTierRouter {
  return new ModelTierRouter(config);
}
