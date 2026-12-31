/**
 * Path C V14-2 — Heterogeneous Model Tiering Router.
 *
 * Flagship coding agents do not run one monolithic model for every turn:
 *   - Fast/cheap execution tier (`deepseek-chat` by default): routine
 *     discovery, edits, and test runs (high KV-cache hit rates).
 *   - Strong reasoning / escalation tier (`deepseek-reasoner` by default):
 *     engaged selectively when raw coding speed fails —
 *       1. DiffVerifier repair / diagnosis
 *       2. Best-of-N Attempt >= N (clean-slate root-cause plan turn)
 *       3. Stuck-loop / zero-diff stall
 *
 * This module is intentionally standalone so V14 consolidation can wire
 * `--tiered-models` without touching AgentToolLoop's core signature here.
 */

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../agent-tool-loop/types.js";

/** Execution vs escalation model tier. */
export type ModelTier = "fast" | "reasoning";

/**
 * Why a turn was (or was not) escalated. `"routine"` and cap/fallback reasons
 * are recorded for telemetry even when the selected tier is `fast`.
 */
export type ModelTierEscalationReason =
  | "routine"
  | "best_of_n_attempt"
  | "verifier_failure"
  | "stuck_turn"
  | "max_reasoning_cap"
  | "reasoning_model_unset"
  | "unsupported_model_fallback";

export interface ModelTierConfig {
  /** Default: `deepseek-chat`. */
  fastModel: string;
  /**
   * Default: `deepseek-reasoner`. Empty / whitespace → reasoning tier is
   * unavailable and every turn falls back to {@link fastModel}.
   */
  reasoningModel: string;
  /**
   * Best-of-N attempt number (1-indexed) at which the next plan/diagnostic
   * turn escalates to the reasoning tier. Default: `2`.
   */
  escalateOnBestOfNAttempt: number;
  /** Escalate when DiffVerifier reports failure / needs repair. Default true. */
  escalateOnVerifierFailure: boolean;
  /** Escalate the next turn after a stuck / zero-diff stall. Default true. */
  escalateOnStuckTurn: boolean;
  /**
   * Hard cap on reasoning-tier turns per task. Further escalations fall back
   * to the fast tier. Default: `4`.
   */
  maxReasoningTurnsPerTask: number;
}

export interface ModelTierDecision {
  tier: ModelTier;
  model: string;
  reason: ModelTierEscalationReason;
}

/** Per-turn signals that drive routing (set by Best-of-N / verifier / stuck loop). */
export interface ModelTierRouteContext {
  /** 1-indexed Best-of-N attempt. */
  bestOfNAttempt?: number;
  /** DiffVerifier failure or verifier diagnosis turn. */
  verifierFailure?: boolean;
  /** Stuck-loop / zero-diff / repeated tool-failure stall. */
  stuckTurn?: boolean;
  /** Test / caller override — bypasses automatic escalation signals. */
  forceTier?: ModelTier;
}

export interface ModelTierUsageStats {
  fastTurns: number;
  reasoningTurns: number;
  fastTokens: number;
  reasoningTokens: number;
  escalationReasons: ModelTierEscalationReason[];
}

export const DEFAULT_FAST_MODEL = "deepseek-chat";
export const DEFAULT_REASONING_MODEL = "deepseek-reasoner";
export const DEFAULT_ESCALATE_ON_BEST_OF_N_ATTEMPT = 2;
export const DEFAULT_MAX_REASONING_TURNS_PER_TASK = 4;

export const DEFAULT_MODEL_TIER_CONFIG: Readonly<ModelTierConfig> = {
  fastModel: DEFAULT_FAST_MODEL,
  reasoningModel: DEFAULT_REASONING_MODEL,
  escalateOnBestOfNAttempt: DEFAULT_ESCALATE_ON_BEST_OF_N_ATTEMPT,
  escalateOnVerifierFailure: true,
  escalateOnStuckTurn: true,
  maxReasoningTurnsPerTask: DEFAULT_MAX_REASONING_TURNS_PER_TASK,
};

/** OpenAI-compatible chat message (wire format), including DeepSeek CoT. */
export type OpenAiCompatibleChatMessage = {
  role: string;
  content?: string | null;
  reasoning_content?: string | null;
  /** Some providers alias CoT as `reasoning`. */
  reasoning?: string | null;
  tool_calls?: unknown;
  tool_call_id?: string;
  name?: string;
  [key: string]: unknown;
};

export function resolveModelTierConfig(
  partial?: Partial<ModelTierConfig>,
): ModelTierConfig {
  const fastModel =
    typeof partial?.fastModel === "string" && partial.fastModel.trim()
      ? partial.fastModel.trim()
      : DEFAULT_FAST_MODEL;
  const reasoningRaw =
    typeof partial?.reasoningModel === "string"
      ? partial.reasoningModel.trim()
      : DEFAULT_REASONING_MODEL;
  const escalateOnBestOfNAttempt = clampPositiveInt(
    partial?.escalateOnBestOfNAttempt,
    DEFAULT_ESCALATE_ON_BEST_OF_N_ATTEMPT,
  );
  const maxReasoningTurnsPerTask = clampPositiveInt(
    partial?.maxReasoningTurnsPerTask,
    DEFAULT_MAX_REASONING_TURNS_PER_TASK,
  );
  return {
    fastModel,
    reasoningModel: reasoningRaw,
    escalateOnBestOfNAttempt,
    escalateOnVerifierFailure: partial?.escalateOnVerifierFailure !== false,
    escalateOnStuckTurn: partial?.escalateOnStuckTurn !== false,
    maxReasoningTurnsPerTask,
  };
}

function clampPositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.floor(value);
}

/** True when the model id looks like a DeepSeek (or compatible) reasoner. */
export function isReasoningModelId(model: string | undefined): boolean {
  if (!model) return false;
  const id = model.trim().toLowerCase();
  if (!id) return false;
  return (
    id === DEFAULT_REASONING_MODEL ||
    id.includes("reasoner") ||
    id.includes("thinking") ||
    /(?:^|[/_.-])r1(?:$|[/_.-])/u.test(id)
  );
}

/**
 * Detect provider errors that mean the reasoning model id is unavailable so
 * the router should fail-safe to the fast tier for the rest of the task.
 */
export function isUnsupportedModelError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error ?? "");
  if (!message.trim()) return false;
  return (
    /unsupported[_\s-]?model/iu.test(message) ||
    /model[_\s-]?(?:not[_\s-]?found|unavailable|does not exist|invalid|unknown)/iu.test(
      message,
    ) ||
    /invalid[_\s-]?model/iu.test(message) ||
    (/HTTP\s*400/iu.test(message) &&
      /model/iu.test(message) &&
      /(?:not|invalid|unknown|unsupported)/iu.test(message)) ||
    (/HTTP\s*404/iu.test(message) && /model/iu.test(message))
  );
}

/**
 * DeepSeek `reasoning_content` compatibility for multi-turn tool calling.
 *
 * Contract (DeepSeek thinking / reasoner ↔ chat handoff):
 * - Targeting the **reasoning** tier: preserve `reasoning_content` on prior
 *   assistant messages (required when `tools` are present; omitting → HTTP 400).
 * - Targeting the **fast** tier: strip `reasoning_content` / `reasoning` so
 *   `deepseek-chat` (non-thinking) never rejects the transcript.
 *
 * Tool call / tool result pairing is never rewritten.
 */
export function normalizeMessagesForModelTier(
  messages: readonly OpenAiCompatibleChatMessage[],
  target:
    | ModelTier
    | ModelTierDecision
    | { tier: ModelTier; model?: string }
    | string,
): OpenAiCompatibleChatMessage[] {
  const tier = resolveNormalizeTargetTier(target);
  if (tier === "reasoning") {
    // Preserve CoT fields as-is; drop only empty/null noise that some clients
    // inject and that DeepSeek still rejects as malformed.
    return messages.map((message) => sanitizeReasoningMessage(message, true));
  }
  return messages.map((message) => sanitizeReasoningMessage(message, false));
}

function resolveNormalizeTargetTier(
  target:
    | ModelTier
    | ModelTierDecision
    | { tier: ModelTier; model?: string }
    | string,
): ModelTier {
  if (target === "fast" || target === "reasoning") return target;
  if (typeof target === "string") {
    return isReasoningModelId(target) ? "reasoning" : "fast";
  }
  if (target && typeof target === "object") {
    if (target.tier === "fast" || target.tier === "reasoning") {
      return target.tier;
    }
    if ("model" in target && typeof target.model === "string") {
      return isReasoningModelId(target.model) ? "reasoning" : "fast";
    }
  }
  return "fast";
}

function sanitizeReasoningMessage(
  message: OpenAiCompatibleChatMessage,
  preserveReasoning: boolean,
): OpenAiCompatibleChatMessage {
  if (preserveReasoning) {
    const next: OpenAiCompatibleChatMessage = { ...message };
    if (
      next.reasoning_content !== undefined &&
      (next.reasoning_content === null ||
        (typeof next.reasoning_content === "string" &&
          next.reasoning_content.length === 0))
    ) {
      delete next.reasoning_content;
    }
    if (
      next.reasoning !== undefined &&
      (next.reasoning === null ||
        (typeof next.reasoning === "string" && next.reasoning.length === 0))
    ) {
      delete next.reasoning;
    }
    return next;
  }

  if (!("reasoning_content" in message) && !("reasoning" in message)) {
    return message;
  }
  const {
    reasoning_content: _reasoningContent,
    reasoning: _reasoning,
    ...rest
  } = message;
  return rest;
}

/**
 * Deterministic fast ↔ reasoning router with per-task usage accounting.
 *
 * Escalation priority when multiple signals fire:
 *   verifier_failure > stuck_turn > best_of_n_attempt > routine
 *
 * Cap / availability always wins: once `maxReasoningTurnsPerTask` is reached
 * or the reasoning model is unset / marked unsupported, every turn is `fast`.
 */
export class ModelTierRouter {
  private readonly config: ModelTierConfig;
  private usage: ModelTierUsageStats;
  private reasoningUnsupported = false;

  constructor(config?: Partial<ModelTierConfig>) {
    this.config = resolveModelTierConfig(config);
    this.usage = emptyUsage();
  }

  getConfig(): Readonly<ModelTierConfig> {
    return this.config;
  }

  isReasoningAvailable(): boolean {
    return (
      !this.reasoningUnsupported && this.config.reasoningModel.trim().length > 0
    );
  }

  /**
   * Mark the reasoning model as unusable for the rest of this task (e.g. after
   * an unsupported-model provider error). Subsequent {@link route} calls
   * return the fast tier.
   */
  markReasoningUnsupported(_error?: unknown): void {
    this.reasoningUnsupported = true;
  }

  route(context: ModelTierRouteContext = {}): ModelTierDecision {
    const fast: ModelTierDecision = {
      tier: "fast",
      model: this.config.fastModel,
      reason: "routine",
    };

    if (!this.config.reasoningModel.trim()) {
      return { ...fast, reason: "reasoning_model_unset" };
    }
    if (this.reasoningUnsupported) {
      return { ...fast, reason: "unsupported_model_fallback" };
    }
    if (this.usage.reasoningTurns >= this.config.maxReasoningTurnsPerTask) {
      return { ...fast, reason: "max_reasoning_cap" };
    }

    if (context.forceTier === "fast") {
      return { ...fast, reason: "routine" };
    }
    if (context.forceTier === "reasoning") {
      return {
        tier: "reasoning",
        model: this.config.reasoningModel,
        reason: "routine",
      };
    }

    const escalation = detectEscalation(context, this.config);
    if (!escalation) {
      return fast;
    }
    return {
      tier: "reasoning",
      model: this.config.reasoningModel,
      reason: escalation,
    };
  }

  /**
   * Record a committed routing decision (and optional token usage) for
   * telemetry. Call once per completed model turn.
   */
  recordUsage(
    decision: ModelTierDecision,
    tokens?: { input?: number; output?: number },
  ): void {
    const input = nonNegInt(tokens?.input);
    const output = nonNegInt(tokens?.output);
    const total = input + output;
    this.usage.escalationReasons.push(decision.reason);
    if (decision.tier === "reasoning") {
      this.usage.reasoningTurns += 1;
      this.usage.reasoningTokens += total;
    } else {
      this.usage.fastTurns += 1;
      this.usage.fastTokens += total;
    }
  }

  getUsage(): ModelTierUsageStats {
    return {
      fastTurns: this.usage.fastTurns,
      reasoningTurns: this.usage.reasoningTurns,
      fastTokens: this.usage.fastTokens,
      reasoningTokens: this.usage.reasoningTokens,
      escalationReasons: [...this.usage.escalationReasons],
    };
  }

  resetUsage(): void {
    this.usage = emptyUsage();
    this.reasoningUnsupported = false;
  }
}

export function createModelTierRouter(
  config?: Partial<ModelTierConfig>,
): ModelTierRouter {
  return new ModelTierRouter(config);
}

function emptyUsage(): ModelTierUsageStats {
  return {
    fastTurns: 0,
    reasoningTurns: 0,
    fastTokens: 0,
    reasoningTokens: 0,
    escalationReasons: [],
  };
}

function nonNegInt(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}

function detectEscalation(
  context: ModelTierRouteContext,
  config: ModelTierConfig,
): ModelTierEscalationReason | undefined {
  // Priority: verifier_failure > stuck_turn > best_of_n_attempt
  if (config.escalateOnVerifierFailure && context.verifierFailure === true) {
    return "verifier_failure";
  }
  if (config.escalateOnStuckTurn && context.stuckTurn === true) {
    return "stuck_turn";
  }
  const attempt = context.bestOfNAttempt;
  if (
    typeof attempt === "number" &&
    Number.isFinite(attempt) &&
    attempt >= config.escalateOnBestOfNAttempt
  ) {
    return "best_of_n_attempt";
  }
  return undefined;
}

export interface TieredModelProviderOptions {
  /** Existing router, or a partial config used to construct one. */
  router?: ModelTierRouter | Partial<ModelTierConfig>;
  /** Fast-tier model (required). */
  fast: AgentToolLoopModel;
  /**
   * Reasoning-tier model. When omitted, escalations still *decide* reasoning
   * but execution fail-safes to {@link fast} and marks the reason
   * `reasoning_model_unset` / uses the fast provider.
   */
  reasoning?: AgentToolLoopModel;
  /** Per-turn escalation signals (Best-of-N / verifier / stuck). */
  resolveContext?: (
    request: AgentModelTurnRequest,
  ) => ModelTierRouteContext | undefined;
}

export interface TieredModelProvider extends AgentToolLoopModel {
  readonly router: ModelTierRouter;
  lastDecision(): ModelTierDecision | undefined;
  getUsage(): ModelTierUsageStats;
}

/**
 * Wrap fast (+ optional reasoning) {@link AgentToolLoopModel} providers so
 * AgentToolLoop can use tiered routing without changing its `completeTurn`
 * signature. Fail-safe: unsupported / unset reasoning → fast retry.
 */
export function createTieredModelProvider(
  options: TieredModelProviderOptions,
): TieredModelProvider {
  const router =
    options.router instanceof ModelTierRouter
      ? options.router
      : createModelTierRouter(options.router);
  const fast = options.fast;
  const reasoning = options.reasoning;
  let lastDecision: ModelTierDecision | undefined;

  const provider: TieredModelProvider = {
    router,
    lastDecision: () => lastDecision,
    getUsage: () => router.getUsage(),
    async completeTurn(
      request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      const context = options.resolveContext?.(request) ?? {};
      let decision = router.route(context);

      // No concrete reasoning provider → execute on fast but keep the
      // escalation reason visible in telemetry when routing wanted reasoning.
      const useReasoning =
        decision.tier === "reasoning" &&
        reasoning !== undefined &&
        router.isReasoningAvailable();

      if (decision.tier === "reasoning" && !useReasoning) {
        decision = {
          tier: "fast",
          model: router.getConfig().fastModel,
          reason: router.getConfig().reasoningModel.trim()
            ? decision.reason === "unsupported_model_fallback"
              ? "unsupported_model_fallback"
              : "reasoning_model_unset"
            : "reasoning_model_unset",
        };
      }

      const active = useReasoning && reasoning ? reasoning : fast;
      const enriched: AgentModelTurnRequest = {
        ...request,
        modelId: decision.model,
      };

      try {
        const response = await active.completeTurn(enriched);
        lastDecision = decision;
        router.recordUsage(decision, {
          input: response.usage?.inputTokens,
          output: response.usage?.outputTokens,
        });
        return response;
      } catch (error) {
        if (
          useReasoning &&
          isUnsupportedModelError(error) &&
          active !== fast
        ) {
          router.markReasoningUnsupported(error);
          const fallback: ModelTierDecision = {
            tier: "fast",
            model: router.getConfig().fastModel,
            reason: "unsupported_model_fallback",
          };
          const response = await fast.completeTurn({
            ...request,
            modelId: fallback.model,
          });
          lastDecision = fallback;
          router.recordUsage(fallback, {
            input: response.usage?.inputTokens,
            output: response.usage?.outputTokens,
          });
          return response;
        }
        throw error;
      }
    },
  };

  return provider;
}
