/**
 * Path C V23 — Heterogeneous Multi-Engine Tiered Routing.
 *
 * Provider-agnostic `TieredModelRouter` with two execution tiers:
 *   - `fast` (e.g. `deepseek-chat`): routine exploration, reads, straightforward edits
 *   - `flagship` (Grok Build / configured flagship via env): escalated on concrete
 *     **live runtime** high-complexity signals (never grader metadata)
 *
 * Escalation triggers (priority order):
 *   1. `deadEndBreakerTriggers > 0` (stuck-loop / repetitive probe breaker)
 *   2. `specVerifier` catch OR repeated `DiffVerifier` failure
 *   3. high-complexity multi-file from **runtime** `touchedSourceFiles` (≥3)
 *      when errors/retries are also present
 *
 * Each task run must own an isolated `TieredModelRouter` + `RouteSignalState`
 * (no shared module/runner slots — concurrency-safe).
 *
 * Telemetry exposes exact per-tier token/call/latency breakdown for Pareto
 * Frontier reports (Pass@1 vs cost/tokens vs latency). When no flagship API
 * key is configured, every turn fail-safes to the primary/fast provider with
 * zero thrown errors.
 *
 * Secrets are never logged or embedded — callers pass opaque providers.
 */

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../agent-tool-loop/types.js";

/** Heterogeneous execution tier. */
export type HeterogeneousModelTier = "fast" | "flagship";

/**
 * Why a turn was (or was not) escalated. Cap / availability reasons are
 * recorded even when the selected tier is `fast`.
 */
export type HeterogeneousEscalationReason =
  | "routine"
  | "dead_end_breaker"
  | "spec_verifier_catch"
  | "diff_verifier_failure"
  | "high_complexity_multifile"
  | "flagship_unavailable"
  | "max_flagship_cap"
  | "force_tier";

export interface HeterogeneousTierConfig {
  /** Default: `deepseek-chat`. */
  fastModel: string;
  /**
   * Flagship model id. Empty / whitespace → flagship tier unavailable and
   * every turn falls back to {@link fastModel}.
   */
  flagshipModel: string;
  /** Escalate after dead-end breaker trips. Default true. */
  escalateOnDeadEndBreaker: boolean;
  /** Escalate on SPEC verifier catch. Default true. */
  escalateOnSpecVerifierCatch: boolean;
  /** Escalate on DiffVerifier failure / repeated repair. Default true. */
  escalateOnDiffVerifierFailure: boolean;
  /** Escalate when the task hint marks multi-file high complexity. Default true. */
  escalateOnHighComplexityMultifile: boolean;
  /**
   * Hard cap on flagship-tier turns per task. Further escalations fall back
   * to the fast tier. Default: `6`.
   */
  maxFlagshipTurnsPerTask: number;
}

export interface HeterogeneousTierDecision {
  tier: HeterogeneousModelTier;
  model: string;
  reason: HeterogeneousEscalationReason;
}

/** Per-turn signals that drive routing. */
export interface HeterogeneousRouteContext {
  /** Dead-end circuit-breaker pivot / hard-block count so far. */
  deadEndBreakerTriggers?: number;
  /** SPEC verifier returned FAIL at least once. */
  specVerifierCatch?: boolean;
  /** DiffVerifier failure count (escalate when > 0, or >= threshold). */
  diffVerifierFailures?: number;
  /**
   * High-complexity multi-file signal from **live runtime** edited files
   * (never grader `mustTouchPaths`). Boolean or count of distinct source
   * files touched so far. Escalate only when errors/retries also fire
   * (see {@link routeContextFromSignals}).
   */
  highComplexityMultifile?: boolean | number;
  /**
   * Soft error/retry signal (tool failures, repair injections) that makes
   * multi-file work eligible for flagship without requiring a breaker trip.
   */
  hasErrorsOrRetries?: boolean;
  /** Test / caller override. */
  forceTier?: HeterogeneousModelTier;
}

/**
 * Mutable per-run routing signal bag. Own one instance per task — never share
 * across concurrent `runTask` calls.
 */
export interface RouteSignalState {
  deadEndBreakerTriggers: number;
  specVerifierCatch: boolean;
  diffVerifierFailures: number;
  /** Distinct runtime source files edited by the agent so far. */
  touchedSourceFiles: Set<string>;
  /** Soft tool-failure / repair-retry counter (not a hard breaker). */
  errorsOrRetries: number;
}

export function createRouteSignalState(): RouteSignalState {
  return {
    deadEndBreakerTriggers: 0,
    specVerifierCatch: false,
    diffVerifierFailures: 0,
    touchedSourceFiles: new Set(),
    errorsOrRetries: 0,
  };
}

/**
 * Project live {@link RouteSignalState} into a routing context.
 * Never reads grader metadata — only runtime counters / touched files.
 */
export function routeContextFromSignals(
  state: RouteSignalState,
  extras?: Partial<HeterogeneousRouteContext>,
): HeterogeneousRouteContext {
  const files = state.touchedSourceFiles.size;
  const hasErrorsOrRetries =
    state.errorsOrRetries > 0 ||
    state.deadEndBreakerTriggers > 0 ||
    state.specVerifierCatch ||
    state.diffVerifierFailures > 0;
  const multifileEligible =
    files >= DEFAULT_MULTIFILE_COMPLEXITY_THRESHOLD && hasErrorsOrRetries;
  return {
    deadEndBreakerTriggers: state.deadEndBreakerTriggers,
    ...(state.specVerifierCatch ? { specVerifierCatch: true } : {}),
    ...(state.diffVerifierFailures > 0
      ? { diffVerifierFailures: state.diffVerifierFailures }
      : {}),
    ...(multifileEligible ? { highComplexityMultifile: files } : {}),
    ...(hasErrorsOrRetries ? { hasErrorsOrRetries: true } : {}),
    ...extras,
  };
}

export interface TierUsageBucket {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

/** Exact per-tier breakdown for Pareto Frontier (Pass@1 vs cost vs latency). */
export interface TierUsageBreakdown {
  fast: TierUsageBucket;
  flagship: TierUsageBucket;
}

export interface HeterogeneousTierUsageStats {
  tierUsage: TierUsageBreakdown;
  escalationReasons: HeterogeneousEscalationReason[];
  /** Convenience totals. */
  fastTurns: number;
  flagshipTurns: number;
  fastTokens: number;
  flagshipTokens: number;
}

export const DEFAULT_HETEROGENEOUS_FAST_MODEL = "deepseek-chat";
export const DEFAULT_HETEROGENEOUS_FLAGSHIP_MODEL = "flagship";
export const DEFAULT_MAX_FLAGSHIP_TURNS_PER_TASK = 6;
/** DiffVerifier failure count at which we escalate (repeated failure). */
export const DEFAULT_DIFF_VERIFIER_ESCALATE_AT = 1;
/** File-count threshold when `highComplexityMultifile` is a number. */
export const DEFAULT_MULTIFILE_COMPLEXITY_THRESHOLD = 3;

export const DEFAULT_HETEROGENEOUS_TIER_CONFIG: Readonly<HeterogeneousTierConfig> =
  {
    fastModel: DEFAULT_HETEROGENEOUS_FAST_MODEL,
    flagshipModel: DEFAULT_HETEROGENEOUS_FLAGSHIP_MODEL,
    escalateOnDeadEndBreaker: true,
    escalateOnSpecVerifierCatch: true,
    escalateOnDiffVerifierFailure: true,
    escalateOnHighComplexityMultifile: true,
    maxFlagshipTurnsPerTask: DEFAULT_MAX_FLAGSHIP_TURNS_PER_TASK,
  };

export function resolveHeterogeneousTierConfig(
  partial?: Partial<HeterogeneousTierConfig>,
): HeterogeneousTierConfig {
  const fastModel =
    typeof partial?.fastModel === "string" && partial.fastModel.trim()
      ? partial.fastModel.trim()
      : DEFAULT_HETEROGENEOUS_FAST_MODEL;
  const flagshipRaw =
    typeof partial?.flagshipModel === "string"
      ? partial.flagshipModel.trim()
      : DEFAULT_HETEROGENEOUS_FLAGSHIP_MODEL;
  return {
    fastModel,
    flagshipModel: flagshipRaw,
    escalateOnDeadEndBreaker: partial?.escalateOnDeadEndBreaker !== false,
    escalateOnSpecVerifierCatch: partial?.escalateOnSpecVerifierCatch !== false,
    escalateOnDiffVerifierFailure:
      partial?.escalateOnDiffVerifierFailure !== false,
    escalateOnHighComplexityMultifile:
      partial?.escalateOnHighComplexityMultifile !== false,
    maxFlagshipTurnsPerTask: clampPositiveInt(
      partial?.maxFlagshipTurnsPerTask,
      DEFAULT_MAX_FLAGSHIP_TURNS_PER_TASK,
    ),
  };
}

function clampPositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.floor(value);
}

function emptyBucket(): TierUsageBucket {
  return { calls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 };
}

function emptyUsage(): HeterogeneousTierUsageStats {
  return {
    tierUsage: { fast: emptyBucket(), flagship: emptyBucket() },
    escalationReasons: [],
    fastTurns: 0,
    flagshipTurns: 0,
    fastTokens: 0,
    flagshipTokens: 0,
  };
}

function nonNegInt(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}

/**
 * Resolve flagship credentials from the environment without ever logging them.
 *
 * Presence of `FLAGSHIP_API_KEY` or `GROK_BUILD_API_KEY` plus a usable
 * `FLAGSHIP_BASE_URL` (OpenAI-compatible chat) marks flagship as available.
 * Missing either → graceful single-provider fallback (no thrown errors).
 */
export interface FlagshipEnvConfig {
  available: boolean;
  /** Present only when available — never log this value. */
  apiKey?: string;
  baseUrl?: string;
  model: string;
  /** Human-readable reason when unavailable (safe — no secrets). */
  unavailableReason?: string;
}

export function resolveFlagshipEnvConfig(
  env: NodeJS.ProcessEnv = process.env,
): FlagshipEnvConfig {
  const apiKey =
    env.FLAGSHIP_API_KEY?.trim() || env.GROK_BUILD_API_KEY?.trim() || "";
  const baseUrl = env.FLAGSHIP_BASE_URL?.trim() || "";
  const model =
    env.FLAGSHIP_MODEL?.trim() ||
    env.GROK_BUILD_MODEL?.trim() ||
    DEFAULT_HETEROGENEOUS_FLAGSHIP_MODEL;

  if (!apiKey) {
    return {
      available: false,
      model,
      unavailableReason:
        "FLAGSHIP_API_KEY / GROK_BUILD_API_KEY unset — using fast tier only",
    };
  }
  if (!baseUrl) {
    return {
      available: false,
      model,
      unavailableReason:
        "FLAGSHIP_BASE_URL unset — flagship chat endpoint unavailable; using fast tier only",
    };
  }
  return {
    available: true,
    apiKey,
    baseUrl,
    model,
  };
}

/**
 * Deterministic fast ↔ flagship router with per-task usage accounting.
 *
 * Escalation priority when multiple signals fire:
 *   dead_end_breaker > spec_verifier_catch > diff_verifier_failure >
 *   high_complexity_multifile > routine
 *
 * Cap / availability always wins: once `maxFlagshipTurnsPerTask` is reached
 * or the flagship model is unset / marked unavailable, every turn is `fast`.
 */
export class TieredModelRouter {
  private readonly config: HeterogeneousTierConfig;
  private usage: HeterogeneousTierUsageStats;
  private flagshipUnavailable = false;

  constructor(config?: Partial<HeterogeneousTierConfig>) {
    this.config = resolveHeterogeneousTierConfig(config);
    this.usage = emptyUsage();
  }

  getConfig(): Readonly<HeterogeneousTierConfig> {
    return this.config;
  }

  isFlagshipAvailable(): boolean {
    return (
      !this.flagshipUnavailable && this.config.flagshipModel.trim().length > 0
    );
  }

  /**
   * Mark the flagship model as unusable for the rest of this task (e.g. after
   * missing API key / unsupported-model provider error). Subsequent
   * {@link route} calls return the fast tier with zero thrown errors.
   */
  markFlagshipUnavailable(_reason?: string): void {
    this.flagshipUnavailable = true;
  }

  route(context: HeterogeneousRouteContext = {}): HeterogeneousTierDecision {
    const fast: HeterogeneousTierDecision = {
      tier: "fast",
      model: this.config.fastModel,
      reason: "routine",
    };

    if (!this.config.flagshipModel.trim()) {
      return { ...fast, reason: "flagship_unavailable" };
    }
    if (this.flagshipUnavailable) {
      return { ...fast, reason: "flagship_unavailable" };
    }
    if (this.usage.flagshipTurns >= this.config.maxFlagshipTurnsPerTask) {
      return { ...fast, reason: "max_flagship_cap" };
    }

    if (context.forceTier === "fast") {
      return { ...fast, reason: "force_tier" };
    }
    if (context.forceTier === "flagship") {
      return {
        tier: "flagship",
        model: this.config.flagshipModel,
        reason: "force_tier",
      };
    }

    const escalation = detectEscalation(context, this.config);
    if (!escalation) {
      return fast;
    }
    return {
      tier: "flagship",
      model: this.config.flagshipModel,
      reason: escalation,
    };
  }

  /**
   * Record a committed routing decision (and optional token / latency usage)
   * for telemetry. Call once per completed model turn.
   */
  recordUsage(
    decision: HeterogeneousTierDecision,
    tokens?: { input?: number; output?: number; latencyMs?: number },
  ): void {
    const input = nonNegInt(tokens?.input);
    const output = nonNegInt(tokens?.output);
    const latencyMs = nonNegInt(tokens?.latencyMs);
    const total = input + output;
    this.usage.escalationReasons.push(decision.reason);
    const bucket =
      decision.tier === "flagship"
        ? this.usage.tierUsage.flagship
        : this.usage.tierUsage.fast;
    bucket.calls += 1;
    bucket.inputTokens += input;
    bucket.outputTokens += output;
    bucket.latencyMs += latencyMs;
    if (decision.tier === "flagship") {
      this.usage.flagshipTurns += 1;
      this.usage.flagshipTokens += total;
    } else {
      this.usage.fastTurns += 1;
      this.usage.fastTokens += total;
    }
  }

  getUsage(): HeterogeneousTierUsageStats {
    return {
      tierUsage: {
        fast: { ...this.usage.tierUsage.fast },
        flagship: { ...this.usage.tierUsage.flagship },
      },
      escalationReasons: [...this.usage.escalationReasons],
      fastTurns: this.usage.fastTurns,
      flagshipTurns: this.usage.flagshipTurns,
      fastTokens: this.usage.fastTokens,
      flagshipTokens: this.usage.flagshipTokens,
    };
  }

  /** Snapshot suitable for {@link EvalRunTelemetry.tierUsage}. */
  getTierUsage(): TierUsageBreakdown {
    return {
      fast: { ...this.usage.tierUsage.fast },
      flagship: { ...this.usage.tierUsage.flagship },
    };
  }

  resetUsage(): void {
    this.usage = emptyUsage();
    this.flagshipUnavailable = false;
  }
}

export function createTieredModelRouter(
  config?: Partial<HeterogeneousTierConfig>,
): TieredModelRouter {
  return new TieredModelRouter(config);
}

function detectEscalation(
  context: HeterogeneousRouteContext,
  config: HeterogeneousTierConfig,
): HeterogeneousEscalationReason | undefined {
  if (
    config.escalateOnDeadEndBreaker &&
    typeof context.deadEndBreakerTriggers === "number" &&
    Number.isFinite(context.deadEndBreakerTriggers) &&
    context.deadEndBreakerTriggers > 0
  ) {
    return "dead_end_breaker";
  }
  if (config.escalateOnSpecVerifierCatch && context.specVerifierCatch === true) {
    return "spec_verifier_catch";
  }
  if (
    config.escalateOnDiffVerifierFailure &&
    typeof context.diffVerifierFailures === "number" &&
    Number.isFinite(context.diffVerifierFailures) &&
    context.diffVerifierFailures >= DEFAULT_DIFF_VERIFIER_ESCALATE_AT
  ) {
    return "diff_verifier_failure";
  }
  if (config.escalateOnHighComplexityMultifile) {
    const hint = context.highComplexityMultifile;
    const multifile =
      hint === true ||
      (typeof hint === "number" &&
        Number.isFinite(hint) &&
        hint >= DEFAULT_MULTIFILE_COMPLEXITY_THRESHOLD);
    // V23: multi-file alone is not enough — require an error/retry signal so
    // clean multi-file tasks stay on fast (audit: turn-1 flagship burn).
    if (
      multifile &&
      (context.hasErrorsOrRetries === true ||
        context.specVerifierCatch === true ||
        (typeof context.diffVerifierFailures === "number" &&
          context.diffVerifierFailures >= DEFAULT_DIFF_VERIFIER_ESCALATE_AT) ||
        (typeof context.deadEndBreakerTriggers === "number" &&
          context.deadEndBreakerTriggers > 0))
    ) {
      return "high_complexity_multifile";
    }
  }
  return undefined;
}

export interface HeterogeneousTieredProviderOptions {
  /** Existing router, or a partial config used to construct one. */
  router?: TieredModelRouter | Partial<HeterogeneousTierConfig>;
  /** Fast-tier model (required). */
  fast: AgentToolLoopModel;
  /**
   * Flagship-tier model. When omitted, escalations still *decide* flagship
   * but execution fail-safes to {@link fast} with reason
   * `flagship_unavailable` — zero thrown errors.
   */
  flagship?: AgentToolLoopModel;
  /** Per-turn escalation signals. */
  resolveContext?: (
    request: AgentModelTurnRequest,
  ) => HeterogeneousRouteContext | undefined;
}

export interface HeterogeneousTieredProvider extends AgentToolLoopModel {
  readonly router: TieredModelRouter;
  lastDecision(): HeterogeneousTierDecision | undefined;
  getUsage(): HeterogeneousTierUsageStats;
  getTierUsage(): TierUsageBreakdown;
}

/**
 * Wrap fast (+ optional flagship) {@link AgentToolLoopModel} providers so
 * AgentToolLoop can use heterogeneous tiered routing without changing its
 * `completeTurn` signature. Fail-safe: missing / unavailable flagship → fast.
 */
export function createHeterogeneousTieredProvider(
  options: HeterogeneousTieredProviderOptions,
): HeterogeneousTieredProvider {
  const router =
    options.router instanceof TieredModelRouter
      ? options.router
      : createTieredModelRouter(options.router);
  const fast = options.fast;
  const flagship = options.flagship;

  // No concrete flagship provider → permanently unavailable (graceful).
  if (!flagship) {
    router.markFlagshipUnavailable("flagship provider unset");
  }

  let lastDecision: HeterogeneousTierDecision | undefined;

  const provider: HeterogeneousTieredProvider = {
    router,
    lastDecision: () => lastDecision,
    getUsage: () => router.getUsage(),
    getTierUsage: () => router.getTierUsage(),
    async completeTurn(
      request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      const context = options.resolveContext?.(request) ?? {};
      let decision = router.route(context);

      const useFlagship =
        decision.tier === "flagship" &&
        flagship !== undefined &&
        router.isFlagshipAvailable();

      if (decision.tier === "flagship" && !useFlagship) {
        decision = {
          tier: "fast",
          model: router.getConfig().fastModel,
          reason: "flagship_unavailable",
        };
      }

      const active = useFlagship && flagship ? flagship : fast;
      const enriched: AgentModelTurnRequest = {
        ...request,
        modelId: decision.model,
      };

      const started = Date.now();
      try {
        const response = await active.completeTurn(enriched);
        lastDecision = decision;
        router.recordUsage(decision, {
          ...(typeof response.usage?.inputTokens === "number"
            ? { input: response.usage.inputTokens }
            : {}),
          ...(typeof response.usage?.outputTokens === "number"
            ? { output: response.usage.outputTokens }
            : {}),
          latencyMs: Math.max(1, Date.now() - started),
        });
        return response;
      } catch (error) {
        // Flagship hard-fail → mark unavailable and retry once on fast.
        if (useFlagship && active !== fast) {
          router.markFlagshipUnavailable(
            error instanceof Error ? error.message : "flagship error",
          );
          const fallback: HeterogeneousTierDecision = {
            tier: "fast",
            model: router.getConfig().fastModel,
            reason: "flagship_unavailable",
          };
          const retryStarted = Date.now();
          const response = await fast.completeTurn({
            ...request,
            modelId: fallback.model,
          });
          lastDecision = fallback;
          router.recordUsage(fallback, {
            ...(typeof response.usage?.inputTokens === "number"
              ? { input: response.usage.inputTokens }
              : {}),
            ...(typeof response.usage?.outputTokens === "number"
              ? { output: response.usage.outputTokens }
              : {}),
            latencyMs: Math.max(1, Date.now() - retryStarted),
          });
          return response;
        }
        throw error;
      }
    },
  };

  return provider;
}

/** @deprecated Prefer {@link createHeterogeneousTieredProvider}. */
export const createTieredRouterProvider = createHeterogeneousTieredProvider;
