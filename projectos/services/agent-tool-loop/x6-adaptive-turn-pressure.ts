/**
 * X6-A — Live wiring for X5-D `applyAdaptiveTurnPressure`.
 *
 * Invoked before each model call once turn/context pressure crosses the
 * threshold. Guarantees the system prompt prefix stays byte-identical.
 */

import {
  ADAPTIVE_CONTEXT_PRESSURE_RATIO,
  ADAPTIVE_TURN_PRESSURE_RATIO,
  applyAdaptiveTurnPressure,
  estimateAdaptiveContextTokens,
  type AdaptiveTurnPressureState,
  type AdaptiveTurnPressureTelemetry,
  type CacheStableMessage,
} from "../harness/prompt-cache-and-budget.js";
import type { AgentLoopMessage } from "./types.js";

export interface AdaptivePressureLoopTelemetry {
  adaptiveComped: number;
  adaptiveCharsSaved: number;
  /** True when every live adaptive pass left the system prefix unchanged. */
  cachePrefixStable: boolean;
  pressureTriggers: number;
}

export function createAdaptivePressureLoopTelemetry(): AdaptivePressureLoopTelemetry {
  return {
    adaptiveComped: 0,
    adaptiveCharsSaved: 0,
    cachePrefixStable: true,
    pressureTriggers: 0,
  };
}

export function shouldApplyAdaptiveTurnPressure(input: {
  currentTurn: number;
  maxTurns: number;
  estimatedContextTokens?: number;
  contextTokenBudget?: number;
  testsPassed?: boolean;
}): boolean {
  if (input.testsPassed === true) return false;
  const maxTurns = Math.max(1, input.maxTurns);
  const turnRatio = Math.max(0, input.currentTurn) / maxTurns;
  if (turnRatio >= ADAPTIVE_TURN_PRESSURE_RATIO) return true;
  const budget = input.contextTokenBudget;
  const tokens = input.estimatedContextTokens;
  if (
    budget !== undefined &&
    budget > 0 &&
    tokens !== undefined &&
    tokens / budget >= ADAPTIVE_CONTEXT_PRESSURE_RATIO
  ) {
    return true;
  }
  return false;
}

function toCacheStableMessages(
  messages: readonly AgentLoopMessage[],
): CacheStableMessage[] {
  return messages.map((message) => {
    if (message.role === "tool") {
      return {
        role: "tool",
        content: message.content,
        toolCallId: message.toolCallId,
      };
    }
    return {
      role: message.role,
      content: message.content,
    };
  });
}

function mergeAdaptiveContent(
  original: readonly AgentLoopMessage[],
  adapted: readonly CacheStableMessage[],
): AgentLoopMessage[] {
  return original.map((message, index) => {
    const next = adapted[index];
    if (!next) return message;
    if (message.role === "tool") {
      return {
        role: "tool",
        toolCallId: message.toolCallId,
        content: next.content,
        ...(message.isError ? { isError: true } : {}),
      };
    }
    if (message.role === "assistant") {
      return {
        role: "assistant",
        content: next.content,
        ...(message.toolCalls ? { toolCalls: message.toolCalls } : {}),
      };
    }
    if (message.role === "system") {
      return { role: "system", content: next.content };
    }
    return { role: "user", content: next.content };
  });
}

export interface ApplyAdaptivePressureToLoopResult {
  messages: AgentLoopMessage[];
  telemetry: AdaptiveTurnPressureTelemetry;
  applied: boolean;
}

/**
 * Apply adaptive late-turn compaction to the live loop transcript.
 * No-ops (returns original messages) when below pressure thresholds.
 */
export function applyAdaptivePressureToLoopMessages(input: {
  messages: readonly AgentLoopMessage[];
  currentTurn: number;
  maxTurns: number;
  testsPassed?: boolean;
  contextTokenBudget?: number;
  estimatedContextTokens?: number;
  systemPrefixText?: string;
  keepRecentTurns?: number;
  staleToolOutputChars?: number;
}): ApplyAdaptivePressureToLoopResult {
  const stable = toCacheStableMessages(input.messages);
  const estimated =
    input.estimatedContextTokens ?? estimateAdaptiveContextTokens(stable);

  const state: AdaptiveTurnPressureState = {
    currentTurn: input.currentTurn,
    maxTurns: input.maxTurns,
    estimatedContextTokens: estimated,
    ...(input.contextTokenBudget !== undefined
      ? { contextTokenBudget: input.contextTokenBudget }
      : {}),
    ...(input.testsPassed !== undefined
      ? { testsPassed: input.testsPassed }
      : {}),
    ...(input.systemPrefixText !== undefined
      ? { systemPrefixText: input.systemPrefixText }
      : {}),
    ...(input.keepRecentTurns !== undefined
      ? { keepRecentTurns: input.keepRecentTurns }
      : {}),
    ...(input.staleToolOutputChars !== undefined
      ? { staleToolOutputChars: input.staleToolOutputChars }
      : {}),
  };

  const result = applyAdaptiveTurnPressure(stable, state);
  if (!result.telemetry.pressureTriggered || result.telemetry.adaptiveComped === 0) {
    return {
      messages: [...input.messages],
      telemetry: result.telemetry,
      applied: false,
    };
  }
  return {
    messages: mergeAdaptiveContent(input.messages, result.messages),
    telemetry: result.telemetry,
    applied: true,
  };
}

export function accumulateAdaptivePressureTelemetry(
  totals: AdaptivePressureLoopTelemetry,
  telemetry: AdaptiveTurnPressureTelemetry,
): void {
  totals.adaptiveComped += telemetry.adaptiveComped;
  totals.adaptiveCharsSaved += telemetry.adaptiveCharsSaved;
  if (telemetry.pressureTriggered) totals.pressureTriggers += 1;
  if (!telemetry.prefixHashUnchanged) {
    totals.cachePrefixStable = false;
  }
}

export {
  ADAPTIVE_TURN_PRESSURE_RATIO,
  ADAPTIVE_CONTEXT_PRESSURE_RATIO,
};
