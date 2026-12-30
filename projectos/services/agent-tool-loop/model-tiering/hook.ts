/**
 * Opt-in AG-12 hook resolution for AgentToolLoopOptions.modelTiering.
 */

import type {
  AgentToolLoopModelTieringOptions,
  AgentToolLoopOptions,
} from "../types.js";
import { ModelTierRouter } from "./router.js";
import type {
  ModelTierRouterConfig,
  ModelTieringHookConfig,
  RunCostBudgetConfig,
} from "./types.js";

function asEnabledFlag(
  value: boolean | { enabled?: boolean } | undefined,
  defaultEnabled = false,
): boolean {
  if (value === undefined) return defaultEnabled;
  if (typeof value === "boolean") return value;
  return value.enabled !== false;
}

export function resolveModelTieringHook(
  options: Pick<AgentToolLoopOptions, "modelTiering">,
): ModelTieringHookConfig {
  const raw = options.modelTiering;
  const enabled = asEnabledFlag(raw, false);
  if (!enabled) {
    return {
      enabled: false,
      router: { primaryModelId: "primary" },
      promptCache: false,
    };
  }

  if (raw === true || raw === undefined || typeof raw !== "object") {
    return {
      enabled: true,
      router: { primaryModelId: "primary" },
      autoPhase: true,
      promptCache: true,
    };
  }

  const config: AgentToolLoopModelTieringOptions = raw;
  const routerPartial = config.router ?? {};
  const routerConfig: ModelTierRouterConfig = {
    ...routerPartial,
    primaryModelId: routerPartial.primaryModelId?.trim() || "primary",
  };

  return {
    enabled: true,
    router: routerConfig,
    autoPhase: config.autoPhase !== false,
    ...(config.phaseOverride ? { phaseOverride: config.phaseOverride } : {}),
    promptCache: config.promptCache !== false,
    ...(config.runBudget ? { runBudget: config.runBudget } : {}),
  };
}

export function createModelTieringRuntime(config: ModelTieringHookConfig): {
  router: ModelTierRouter;
  promptCacheEnabled: boolean;
  runBudget?: RunCostBudgetConfig;
  autoPhase: boolean;
  phaseOverride?: ModelTieringHookConfig["phaseOverride"];
} {
  return {
    router: new ModelTierRouter(config.router),
    promptCacheEnabled: config.promptCache !== false,
    ...(config.runBudget ? { runBudget: config.runBudget } : {}),
    autoPhase: config.autoPhase !== false,
    ...(config.phaseOverride ? { phaseOverride: config.phaseOverride } : {}),
  };
}
