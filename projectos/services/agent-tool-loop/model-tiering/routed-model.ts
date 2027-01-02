/**
 * AG-12 routed AgentToolLoopModel wrapper.
 *
 * Selects a per-phase model via ModelTierRouter and falls back to the primary
 * model on rate-limit / retryable provider errors. Keeps the AgentToolLoopModel
 * surface unchanged for callers.
 */

import { classifyProviderError, isRetryableFault } from "../checkpoint/retry.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";
import { ModelTierRouter } from "./router.js";
import type { ModelPhase, ModelTierSelection } from "./types.js";

export interface TieredModelResolveContext {
  selection: ModelTierSelection;
  request: AgentModelTurnRequest;
}

export interface CreateRoutedAgentToolLoopModelOptions {
  router: ModelTierRouter;
  /**
   * Resolve a concrete AgentToolLoopModel for a selection.
   * When omitted / returns undefined, `primary` is used.
   */
  resolveModel?: (
    ctx: TieredModelResolveContext,
  ) => AgentToolLoopModel | undefined | Promise<AgentToolLoopModel | undefined>;
  /** Primary model used for the coder default path and all fallbacks. */
  primary: AgentToolLoopModel;
  /**
   * Optional phase provider. When omitted, reads `request.phase` (extended
   * field) and defaults to "coder".
   */
  resolvePhase?: (request: AgentModelTurnRequest) => ModelPhase;
  /** Prefer lower-cost tier when soft budget warns (mutable flag). */
  preferLowerCost?: () => boolean;
}

export interface RoutedModelTurnMeta {
  selection: ModelTierSelection;
  attempts: number;
}

/**
 * Wrap a primary AgentToolLoopModel with phase-aware routing + fallback.
 */
export function createRoutedAgentToolLoopModel(
  options: CreateRoutedAgentToolLoopModelOptions,
): AgentToolLoopModel & {
  lastTurnMeta: () => RoutedModelTurnMeta | undefined;
} {
  let lastMeta: RoutedModelTurnMeta | undefined;

  const model: AgentToolLoopModel & {
    lastTurnMeta: () => RoutedModelTurnMeta | undefined;
  } = {
    lastTurnMeta: () => lastMeta,
    async completeTurn(
      request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      const phase =
        options.resolvePhase?.(request) ??
        request.phase ??
        "coder";
      const preferLowerCost = options.preferLowerCost?.() === true;

      let selection = options.router.route({
        phase,
        ...(preferLowerCost ? { preferLowerCost: true } : {}),
      });

      let attempts = 0;
      const tryOnce = async (
        sel: ModelTierSelection,
      ): Promise<AgentModelTurnResponse> => {
        attempts += 1;
        const resolved = options.resolveModel
          ? await options.resolveModel({ selection: sel, request })
          : undefined;
        const active = resolved ?? options.primary;
        const enriched: AgentModelTurnRequest = {
          ...request,
          phase: sel.phase,
          modelId: sel.modelId,
          effort: sel.effort,
          ...(sel.maxOutputTokens !== undefined
            ? { maxOutputTokens: sel.maxOutputTokens }
            : {}),
        };
        return active.completeTurn(enriched);
      };

      try {
        const response = await tryOnce(selection);
        lastMeta = { selection, attempts };
        return response;
      } catch (error) {
        if (!options.router.shouldFallbackOnError()) {
          throw error;
        }
        const fault = classifyProviderError(error);
        if (fault.kind === "abort") {
          throw error;
        }
        const selectedDiffers =
          selection.modelId !== options.router.getPrimaryModelId();
        const retryable = isRetryableFault(fault.kind);
        // Fall back on rate-limit / server / network, or when a non-primary
        // tier model fails (misconfigured / unavailable model id).
        if (!retryable && !selectedDiffers) {
          throw error;
        }

        const reason =
          fault.kind === "rate_limit"
            ? "rate_limit"
            : fault.kind === "server_error"
              ? "server_error"
              : fault.kind === "network"
                ? "network"
                : `model_error:${fault.message}`;
        selection = options.router.fallbackToPrimary(phase, reason);
        const response = await tryOnce(selection);
        lastMeta = { selection, attempts };
        return response;
      }
    },
  };

  return model;
}
