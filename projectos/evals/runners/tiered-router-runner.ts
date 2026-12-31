/**
 * Path C V23 — `--runner tiered-router` eval bridge.
 *
 * Heterogeneous multi-engine tiered routing with **strict per-task isolation**:
 *   - Every `runTask` owns its own `TieredModelRouter` + `RouteSignalState`
 *   - Live runtime signals from AgentToolLoop (dead-end breaker, DiffVerifier /
 *     specVerifier catches, touched source files) — NEVER grader metadata
 *   - Concurrency-safe under default `--concurrency 2` (no shared `__contextSlot`)
 *
 * Providers:
 *   - fast: DeepSeek / OpenAI-compatible (`DEEPSEEK_API_KEY`, `deepseek-chat`)
 *   - flagship: configured via `FLAGSHIP_API_KEY`|`GROK_BUILD_API_KEY` +
 *     `FLAGSHIP_BASE_URL` (+ optional `FLAGSHIP_MODEL`)
 *
 * When no flagship credentials are configured, the runner fail-safes to the
 * primary (fast) provider with zero thrown errors — CI-safe skip/error only
 * when the fast key itself is missing.
 *
 * Never hardcodes or logs API keys / secrets.
 */
import {
  createHeterogeneousTieredProvider,
  createRouteSignalState,
  createTieredModelRouter,
  resolveFlagshipEnvConfig,
  routeContextFromSignals,
  type HeterogeneousRouteContext,
  type HeterogeneousTieredProvider,
  type RouteSignalState,
  type TierUsageBreakdown,
  type TieredModelRouter,
} from "../../services/harness/model-router.js";
import type { AgentToolLoopModel } from "../../services/agent-tool-loop/index.js";
import type { EvalAgentRunner, EvalRunTelemetry, EvalTaskContext } from "../types.js";
import {
  createDeepSeekEvalRunner,
  type DeepSeekEvalRunnerOptions,
} from "./deepseek-runner.js";
import {
  createOpenAiCompatibleToolLoopModel,
  resolveDeepSeekConfig,
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
} from "./openai-compatible-model.js";

export const TIERED_ROUTER_RUNNER_ID = "tiered-router" as const;

export interface TieredRouterEvalRunnerOptions
  extends Omit<DeepSeekEvalRunnerOptions, "tieredModels" | "reasonerModel"> {
  /**
   * Optional injected flagship model (unit tests). When omitted, resolved
   * from FLAGSHIP_* / GROK_BUILD_* env — or left unset for single-provider
   * fallback.
   */
  flagshipModelOverride?: AgentToolLoopModel;
  /**
   * Optional injected routing context resolver (unit tests). When omitted,
   * live {@link RouteSignalState} from AgentToolLoop drives routing.
   * Must NOT read grader metadata (`task.grading.*`).
   */
  resolveRouteContext?: (
    ctx: EvalTaskContext,
    signals: RouteSignalState,
  ) => HeterogeneousRouteContext | undefined;
}

export interface IsolatedTieredRouterTask {
  model: HeterogeneousTieredProvider;
  router: TieredModelRouter;
  signals: RouteSignalState;
  getTierUsage: () => TierUsageBreakdown;
  flagshipConfigured: boolean;
}

/**
 * Build an isolated fast/flagship provider + router + signal bag for ONE task.
 * Call once per `runTask` — never reuse across concurrent tasks.
 */
export function createIsolatedTieredRouterTask(
  options: TieredRouterEvalRunnerOptions = {},
  ctxForResolver?: EvalTaskContext,
): IsolatedTieredRouterTask | { missingKey: string } {
  const signals = createRouteSignalState();
  const resolveContext = (): HeterogeneousRouteContext => {
    if (options.resolveRouteContext && ctxForResolver) {
      return (
        options.resolveRouteContext(ctxForResolver, signals) ??
        routeContextFromSignals(signals)
      );
    }
    return routeContextFromSignals(signals);
  };

  if (options.modelOverride) {
    const flagshipConfigured = options.flagshipModelOverride !== undefined;
    const router = createTieredModelRouter({
      fastModel: options.model?.trim() || DEFAULT_DEEPSEEK_MODEL,
      flagshipModel: flagshipConfigured ? "flagship" : "",
    });
    if (!flagshipConfigured) {
      router.markFlagshipUnavailable("flagship provider unset");
    }

    const provider = createHeterogeneousTieredProvider({
      router,
      fast: options.modelOverride,
      ...(options.flagshipModelOverride
        ? { flagship: options.flagshipModelOverride }
        : {}),
      resolveContext,
    });
    return {
      model: provider,
      router,
      signals,
      getTierUsage: () => provider.getTierUsage(),
      flagshipConfigured,
    };
  }

  const envConfig = resolveDeepSeekConfig();
  const apiKey = options.apiKey?.trim() || envConfig.apiKey;
  if (!apiKey) {
    return {
      missingKey:
        "DEEPSEEK_API_KEY is unset; skipping tiered-router eval (fast tier required)",
    };
  }

  const baseUrl =
    options.baseUrl?.trim() || envConfig.baseUrl || DEFAULT_DEEPSEEK_BASE_URL;
  const fastModelId =
    options.model?.trim() || envConfig.model || DEFAULT_DEEPSEEK_MODEL;
  const shared = {
    apiKey,
    baseUrl,
    maxOutputTokens: options.maxOutputTokens ?? 4096,
    timeoutMs: options.requestTimeoutMs ?? 90_000,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  };
  const fast = createOpenAiCompatibleToolLoopModel({
    ...shared,
    model: fastModelId,
  });

  const flagshipEnv = resolveFlagshipEnvConfig();
  let flagship: AgentToolLoopModel | undefined = options.flagshipModelOverride;
  let flagshipModelId = flagshipEnv.model;

  if (!flagship && flagshipEnv.available) {
    flagshipModelId = flagshipEnv.model;
    flagship = createOpenAiCompatibleToolLoopModel({
      apiKey: flagshipEnv.apiKey!,
      baseUrl: flagshipEnv.baseUrl!,
      model: flagshipModelId,
      maxOutputTokens: options.maxOutputTokens ?? 4096,
      timeoutMs: options.requestTimeoutMs ?? 90_000,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  }

  const router = createTieredModelRouter({
    fastModel: fastModelId,
    flagshipModel: flagship ? flagshipModelId : "",
  });
  if (!flagship) {
    router.markFlagshipUnavailable(flagshipEnv.unavailableReason);
  }

  const provider = createHeterogeneousTieredProvider({
    router,
    fast,
    ...(flagship ? { flagship } : {}),
    resolveContext,
  });

  return {
    model: provider,
    router,
    signals,
    getTierUsage: () => provider.getTierUsage(),
    flagshipConfigured: flagship !== undefined,
  };
}

/**
 * Credential / availability probe. Prefer
 * {@link createIsolatedTieredRouterTask} for live per-task runs.
 */
export function resolveTieredRouterModels(
  options: TieredRouterEvalRunnerOptions = {},
):
  | {
      model: AgentToolLoopModel;
      router: ReturnType<typeof createTieredModelRouter>;
      getTierUsage: () => TierUsageBreakdown;
      flagshipConfigured: boolean;
      signals: RouteSignalState;
    }
  | { missingKey: string } {
  const isolated = createIsolatedTieredRouterTask(options);
  if ("missingKey" in isolated) return isolated;
  return {
    model: isolated.model,
    router: isolated.router,
    getTierUsage: isolated.getTierUsage,
    flagshipConfigured: isolated.flagshipConfigured,
    signals: isolated.signals,
  };
}

/**
 * Live eval runner for `--runner tiered-router`. Reuses the Path C DeepSeek
 * AgentToolLoop surface with a heterogeneous fast/flagship model provider.
 *
 * V23: each `runTask` constructs a fresh router + RouteSignalState + provider
 * so concurrent tasks never cross-talk on `resetUsage` / route context.
 */
export function createTieredRouterEvalRunner(
  options: TieredRouterEvalRunnerOptions = {},
): EvalAgentRunner {
  // Probe credentials once so missing-key skip is consistent (no secrets logged).
  const probe = createIsolatedTieredRouterTask(options);
  const missingKey = "missingKey" in probe ? probe.missingKey : undefined;

  return {
    id: options.id ?? TIERED_ROUTER_RUNNER_ID,
    async runTask(ctx: EvalTaskContext) {
      const started = Date.now();
      if (missingKey) {
        return {
          taskId: ctx.task.id,
          turns: 0,
          durationMs: Math.max(1, Date.now() - started),
          toolCalls: [],
          filesWritten: [],
          model: options.model?.trim() || DEFAULT_DEEPSEEK_MODEL,
          error: missingKey,
          notes: "tiered-router skipped (missing DEEPSEEK_API_KEY for fast tier)",
        };
      }

      // Strict per-task isolation: fresh router + signals + provider every run.
      const isolated = createIsolatedTieredRouterTask(options, ctx);
      if ("missingKey" in isolated) {
        return {
          taskId: ctx.task.id,
          turns: 0,
          durationMs: Math.max(1, Date.now() - started),
          toolCalls: [],
          filesWritten: [],
          model: options.model?.trim() || DEFAULT_DEEPSEEK_MODEL,
          error: isolated.missingKey,
          notes: "tiered-router skipped (missing DEEPSEEK_API_KEY for fast tier)",
        };
      }

      const inner = createDeepSeekEvalRunner({
        ...options,
        id: options.id ?? TIERED_ROUTER_RUNNER_ID,
        modelOverride: isolated.model,
        // Heterogeneous router owns escalation; disable DeepSeek-internal reasoner.
        tieredModels: false,
        routeSignals: isolated.signals,
      });

      const trace = await inner.runTask(ctx);
      const tierUsage = isolated.getTierUsage();
      const telemetry: EvalRunTelemetry = {
        ...(trace.telemetry ?? {}),
        tierUsage,
      };
      return {
        ...trace,
        model:
          trace.model ??
          options.model?.trim() ??
          resolveDeepSeekConfig().model ??
          DEFAULT_DEEPSEEK_MODEL,
        telemetry,
        notes: [
          trace.notes,
          isolated.flagshipConfigured
            ? "tiered-router: flagship configured (per-task isolated)"
            : "tiered-router: single-provider fallback (no flagship key/base URL)",
        ]
          .filter(Boolean)
          .join("; "),
      };
    },
  };
}
