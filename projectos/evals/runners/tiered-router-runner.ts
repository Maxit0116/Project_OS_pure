/**
 * Path C V22 — `--runner tiered-router` eval bridge.
 *
 * Heterogeneous multi-engine tiered routing:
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
  createTieredModelRouter,
  resolveFlagshipEnvConfig,
  type HeterogeneousRouteContext,
  type TierUsageBreakdown,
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
  /** Optional injected routing context resolver (unit tests / live wiring). */
  resolveRouteContext?: (
    ctx: EvalTaskContext,
  ) => HeterogeneousRouteContext | undefined;
}

function estimateMultifileComplexity(ctx: EvalTaskContext): number {
  const paths = new Set<string>();
  for (const p of ctx.task.grading.mustTouchPaths ?? []) paths.add(p);
  for (const a of ctx.task.grading.fileAssertions ?? []) paths.add(a.path);
  return paths.size;
}

function defaultRouteContext(ctx: EvalTaskContext): HeterogeneousRouteContext {
  const files = estimateMultifileComplexity(ctx);
  return {
    ...(files >= 3 ? { highComplexityMultifile: files } : {}),
  };
}

/**
 * Build the heterogeneous fast/flagship AgentToolLoopModel, or report a
 * missing fast-tier key (flagship absence is never an error).
 */
export function resolveTieredRouterModels(
  options: TieredRouterEvalRunnerOptions = {},
):
  | {
      model: AgentToolLoopModel;
      router: ReturnType<typeof createTieredModelRouter>;
      getTierUsage: () => TierUsageBreakdown;
      flagshipConfigured: boolean;
    }
  | { missingKey: string } {
  if (options.modelOverride) {
    const flagshipConfigured = options.flagshipModelOverride !== undefined;
    const router = createTieredModelRouter({
      fastModel: options.model?.trim() || DEFAULT_DEEPSEEK_MODEL,
      flagshipModel: flagshipConfigured ? "flagship" : "",
    });
    if (!flagshipConfigured) {
      router.markFlagshipUnavailable("flagship provider unset");
    }
    return {
      model: options.modelOverride,
      router,
      getTierUsage: () => router.getTierUsage(),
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

  // Mutable slot filled by createTieredRouterEvalRunner so resolveContext can
  // see the current EvalTaskContext without closing over a stale value.
  const contextSlot: { current?: EvalTaskContext } = {};

  const provider = createHeterogeneousTieredProvider({
    router,
    fast,
    ...(flagship ? { flagship } : {}),
    resolveContext: () => {
      if (!contextSlot.current) return {};
      return (
        options.resolveRouteContext?.(contextSlot.current) ??
        defaultRouteContext(contextSlot.current)
      );
    },
  });

  // Attach the slot so the runner can update it per task.
  (provider as AgentToolLoopModel & { __contextSlot?: typeof contextSlot }).__contextSlot =
    contextSlot;

  return {
    model: provider,
    router,
    getTierUsage: () => provider.getTierUsage(),
    flagshipConfigured: flagship !== undefined,
  };
}

/**
 * Live eval runner for `--runner tiered-router`. Reuses the Path C DeepSeek
 * AgentToolLoop surface with a heterogeneous fast/flagship model provider.
 */
export function createTieredRouterEvalRunner(
  options: TieredRouterEvalRunnerOptions = {},
): EvalAgentRunner {
  const resolved = resolveTieredRouterModels(options);

  if ("missingKey" in resolved) {
    return {
      id: options.id ?? TIERED_ROUTER_RUNNER_ID,
      async runTask(ctx) {
        const started = Date.now();
        return {
          taskId: ctx.task.id,
          turns: 0,
          durationMs: Math.max(1, Date.now() - started),
          toolCalls: [],
          filesWritten: [],
          model: options.model?.trim() || DEFAULT_DEEPSEEK_MODEL,
          error: resolved.missingKey,
          notes: "tiered-router skipped (missing DEEPSEEK_API_KEY for fast tier)",
        };
      },
    };
  }

  const inner = createDeepSeekEvalRunner({
    ...options,
    id: options.id ?? TIERED_ROUTER_RUNNER_ID,
    modelOverride: resolved.model,
    // Heterogeneous router owns escalation; disable DeepSeek-internal reasoner.
    tieredModels: false,
  });

  return {
    id: inner.id,
    async runTask(ctx: EvalTaskContext) {
      const slot = (
        resolved.model as AgentToolLoopModel & {
          __contextSlot?: { current?: EvalTaskContext };
        }
      ).__contextSlot;
      if (slot) slot.current = ctx;

      resolved.router.resetUsage();
      if (!resolved.flagshipConfigured) {
        resolved.router.markFlagshipUnavailable("flagship not configured");
      }

      const trace = await inner.runTask(ctx);
      const tierUsage = resolved.getTierUsage();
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
          resolved.flagshipConfigured
            ? "tiered-router: flagship configured"
            : "tiered-router: single-provider fallback (no flagship key/base URL)",
        ]
          .filter(Boolean)
          .join("; "),
      };
    },
  };
}
