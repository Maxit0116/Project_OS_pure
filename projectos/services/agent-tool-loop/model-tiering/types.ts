/**
 * AG-12 Model Tiering Router & Prompt-Cache Stability types.
 *
 * Standalone under `model-tiering/` so parallel V4 threads can land without
 * owning loop persistence or sandbox FS.
 */

import type { ThinkingDepth } from "../../../contracts/settings.js";

/** Coding-agent phases that select model tier + effort. */
export const MODEL_PHASES = [
  "planner",
  "coder",
  "summarizer",
  "verifier",
] as const;

export type ModelPhase = (typeof MODEL_PHASES)[number];

/** Capability tier hints (provider-agnostic). */
export const MODEL_CAPABILITY_TIERS = ["fast", "balanced", "deep"] as const;
export type ModelCapabilityTier = (typeof MODEL_CAPABILITY_TIERS)[number];

/** Provider family used for model id mapping. */
export const MODEL_PROVIDER_FAMILIES = [
  "anthropic",
  "openai",
  "auto",
] as const;
export type ModelProviderFamily = (typeof MODEL_PROVIDER_FAMILIES)[number];

export type ModelEffort = ThinkingDepth;

export interface ModelPhaseRoleConfig {
  /** Concrete model id override for this phase. */
  modelId?: string;
  /** Provider family override (defaults to router primary). */
  provider?: ModelProviderFamily;
  /** Capability tier override (used when modelId is omitted). */
  tier?: ModelCapabilityTier;
  /** Thinking / reasoning effort for this phase. */
  effort?: ModelEffort;
  /** Optional max output tokens for this phase. */
  maxOutputTokens?: number;
}

export interface ProviderModelMap {
  anthropic?: Partial<Record<ModelCapabilityTier, string>>;
  openai?: Partial<Record<ModelCapabilityTier, string>>;
  auto?: Partial<Record<ModelCapabilityTier, string>>;
}

export interface ModelTierRouterConfig {
  /** Primary / fallback model id (required). */
  primaryModelId: string;
  /** Primary provider family (default "auto"). */
  primaryProvider?: ModelProviderFamily;
  /** Default effort when a phase does not override (default "medium"). */
  defaultEffort?: ModelEffort;
  /** Default max output tokens when a phase does not override. */
  defaultMaxOutputTokens?: number;
  /** Per-phase overrides. */
  roles?: Partial<Record<ModelPhase, ModelPhaseRoleConfig>>;
  /** Default capability tier per phase (when role.modelId / role.tier omitted). */
  phaseTiers?: Partial<Record<ModelPhase, ModelCapabilityTier>>;
  /** Provider → capability-tier → concrete model id mapping. */
  providerModels?: ProviderModelMap;
  /**
   * When true (default), routing errors / rate-limits fall back to
   * `primaryModelId` automatically.
   */
  fallbackToPrimaryOnError?: boolean;
}

export interface ModelTierSelection {
  phase: ModelPhase;
  modelId: string;
  provider: ModelProviderFamily;
  tier: ModelCapabilityTier;
  effort: ModelEffort;
  maxOutputTokens?: number;
  /** True when this selection used the primary model as a fallback. */
  usedFallback: boolean;
  fallbackReason?: string;
}

export interface ModelTierRouteRequest {
  phase: ModelPhase;
  /**
   * Force fallback to primary (e.g. previous attempt failed with 429).
   * When set, selection.usedFallback is true.
   */
  forceFallback?: boolean;
  fallbackReason?: string;
  /** Soft-budget hint: prefer a cheaper (fast) tier for this turn. */
  preferLowerCost?: boolean;
}

export interface PromptCachePrefixParts {
  /** Byte-stable system prompt (no volatile timestamps / run ids). */
  systemPrompt: string;
  /** Canonical, name-sorted tool definitions. */
  toolsJson: string;
  /** Optional static repo-map block already folded into systemPrompt. */
  repoMapIncluded: boolean;
}

export interface PromptCachePrefixSnapshot {
  /** Concatenated cacheable prefix bytes (utf8). */
  prefixText: string;
  /** SHA-256 hex of prefixText. */
  prefixHash: string;
  /** Estimated tokens for the cacheable prefix (chars/4). */
  estimatedPrefixTokens: number;
  parts: PromptCachePrefixParts;
}

export interface PromptCacheTurnTelemetry {
  turn: number;
  phase: ModelPhase;
  prefixHash: string;
  /** True when prefixHash matches the previous turn in this run. */
  prefixStable: boolean;
  estimatedPrefixTokens: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  inputTokens: number;
  outputTokens: number;
  modelId: string;
  estimatedCostUsd?: number;
}

export interface RunCostBudgetConfig {
  /** Hard stop when cumulative tokens (in+out) reach this. */
  maxTokens?: number;
  /** Soft warning ratio of maxTokens (default 0.7). */
  softTokenRatio?: number;
  /** Hard stop when estimated USD cost reaches this. */
  maxCostUsd?: number;
  /** Soft warning ratio of maxCostUsd (default 0.7). */
  softCostRatio?: number;
  /**
   * Pricing used for estimated cost accounting (USD per 1M tokens).
   * Defaults are conservative placeholders for offline accounting.
   */
  pricing?: {
    inputPerMillion: number;
    outputPerMillion: number;
    /** Optional discounted rate for cache-read input tokens. */
    cacheReadPerMillion?: number;
  };
}

export type BudgetGuardLevel = "ok" | "soft_warning" | "hard_stop";

export type BudgetSoftAction = "compact" | "lower_tier";

export interface BudgetGuardVerdict {
  level: BudgetGuardLevel;
  reason: string;
  tokensUsed: number;
  costUsd: number;
  softAction?: BudgetSoftAction;
  /** Populated on hard_stop for AgentToolLoop stopReason. */
  stopReason?: "token_budget" | "cost_budget";
}

export interface PhaseTokenCostAccount {
  phase: ModelPhase;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  estimatedCostUsd: number;
}

export interface ModelTieringHookConfig {
  enabled: boolean;
  router: ModelTierRouterConfig;
  /** Infer phase from turn / tools / compaction (default true). */
  autoPhase?: boolean;
  /** Force a phase for every turn (tests / callers). */
  phaseOverride?: ModelPhase;
  /** Prompt-cache prefix discipline + telemetry (default true when enabled). */
  promptCache?: boolean;
  /** Optional per-run token/cost guardrails. */
  runBudget?: RunCostBudgetConfig;
}
