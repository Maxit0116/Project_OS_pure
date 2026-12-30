/**
 * Shared trajectory failure helpers (V10-2 stuck_loop refinements).
 * Used by the deterministic grader and the AG-14 classifier.
 */

import type { EvalRunTrace } from "./types.js";

/** Stable fingerprint of tool name + args for identical-call detection. */
export function toolCallIdentityKey(call: {
  name: string;
  args?: Record<string, unknown>;
  path?: string;
  error?: string;
}): string {
  const args =
    call.args && Object.keys(call.args).length > 0
      ? stableJson(call.args)
      : call.path
        ? stableJson({ path: call.path })
        : "";
  // When args are unavailable, fall back to name+path+error so adapted
  // retries (different error / different path) do not look identical.
  const errorPart = args ? "" : (call.error ?? "");
  return `${call.name}\u0000${args}\u0000${errorPart}`;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(",")}}`;
}

/**
 * True when ≥ maxConsecutive tool failures occur in a row (any args).
 * Used only when behavioral verification also failed — see
 * {@link shouldFailStuckLoop}.
 */
export function hasConsecutiveToolErrorLoop(
  trace: EvalRunTrace,
  maxConsecutive: number,
): boolean {
  let streak = 0;
  for (const call of trace.toolCalls) {
    if (!call.ok) {
      streak += 1;
      if (streak >= maxConsecutive) return true;
    } else {
      streak = 0;
    }
  }
  return false;
}

/**
 * True when the agent repeated the **exact same** failing tool call
 * (identical tool + args) ≥ maxConsecutive times in a row without adapting.
 */
export function hasIdenticalFailingToolLoop(
  trace: EvalRunTrace,
  maxConsecutive: number,
): boolean {
  let streak = 0;
  let lastKey: string | null = null;
  for (const call of trace.toolCalls) {
    if (!call.ok) {
      const key = toolCallIdentityKey(call);
      if (lastKey !== null && key === lastKey) {
        streak += 1;
      } else {
        streak = 1;
        lastKey = key;
      }
      if (streak >= maxConsecutive) return true;
    } else {
      streak = 0;
      lastKey = null;
    }
  }
  return false;
}

/**
 * V10-2 stuck_loop rule:
 * - Always fail when identical failing tool+args repeat ≥ N times.
 * - Otherwise, consecutive (adapted) tool errors only fail when behavioral
 *   tests / tsc did **not** pass. Self-recovered edit_file misses that still
 *   ship green final verification must PASS.
 */
export function shouldFailStuckLoop(input: {
  trace: EvalRunTrace;
  maxConsecutive: number;
  behavioralVerificationFailed: boolean;
}): boolean {
  if (hasIdenticalFailingToolLoop(input.trace, input.maxConsecutive)) {
    return true;
  }
  if (!input.behavioralVerificationFailed) {
    return false;
  }
  return hasConsecutiveToolErrorLoop(input.trace, input.maxConsecutive);
}
