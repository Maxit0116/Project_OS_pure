/**
 * AG-12 Model Tiering Router & Prompt-Cache Stability.
 *
 * Strict ownership: this directory only. Parallel V4 threads own durability
 * wiring and eval harnesses — do not import those modules from here.
 */

export {
  MODEL_PHASES,
  MODEL_CAPABILITY_TIERS,
  MODEL_PROVIDER_FAMILIES,
} from "./types.js";
export type {
  ModelPhase,
  ModelCapabilityTier,
  ModelProviderFamily,
  ModelEffort,
  ModelPhaseRoleConfig,
  ProviderModelMap,
  ModelTierRouterConfig,
  ModelTierSelection,
  ModelTierRouteRequest,
  PromptCachePrefixParts,
  PromptCachePrefixSnapshot,
  PromptCacheTurnTelemetry,
  RunCostBudgetConfig,
  BudgetGuardLevel,
  BudgetSoftAction,
  BudgetGuardVerdict,
  PhaseTokenCostAccount,
  ModelTieringHookConfig,
} from "./types.js";

export {
  ModelTierRouter,
  createModelTierRouter,
  mergeModelTierRouterConfig,
  DEFAULT_PHASE_TIERS,
  DEFAULT_PHASE_EFFORT,
  DEFAULT_PROVIDER_MODELS,
} from "./router.js";

export {
  stableStringify,
  canonicalizeTools,
  hashPrefixText,
  findVolatilePrefixMarkers,
  buildCacheablePrefix,
  assertPrefixCacheSafe,
  PromptCacheTelemetryTracker,
} from "./prefix-stability.js";

export {
  RunBudgetGuard,
  mergeRunCostBudget,
  estimateUsageCostUsd,
  DEFAULT_SOFT_TOKEN_RATIO,
  DEFAULT_SOFT_COST_RATIO,
  DEFAULT_RUN_BUDGET_PRICING,
} from "./budget-guardrails.js";
export type { UsageDelta } from "./budget-guardrails.js";

export {
  inferModelPhase,
  isPlanningToolName,
  isVerifierToolName,
} from "./phase-infer.js";
export type { PhaseInferContext } from "./phase-infer.js";

export { createRoutedAgentToolLoopModel } from "./routed-model.js";
export type {
  CreateRoutedAgentToolLoopModelOptions,
  TieredModelResolveContext,
  RoutedModelTurnMeta,
} from "./routed-model.js";

export {
  resolveModelTieringHook,
  createModelTieringRuntime,
} from "./hook.js";
