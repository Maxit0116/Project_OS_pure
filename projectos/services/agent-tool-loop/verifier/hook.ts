/**
 * Opt-in V8-2 postEditVerifier hook resolution for AgentToolLoopOptions.
 */

import type { AgentToolLoopOptions } from "../types.js";
import type {
  AgentToolLoopPostEditVerifierOptions,
  PostEditVerifierState,
  ResolvedPostEditVerifier,
} from "./types.js";

export const DEFAULT_MAX_REPAIR_ROUNDS = 2;
export const DEFAULT_POST_EDIT_TIMEOUT_MS = 15_000;

function asEnabledFlag(
  value: boolean | { enabled?: boolean } | undefined,
  defaultEnabled = false,
): boolean {
  if (value === undefined) return defaultEnabled;
  if (typeof value === "boolean") return value;
  return value.enabled !== false;
}

export function resolvePostEditVerifier(
  options: Pick<AgentToolLoopOptions, "postEditVerifier">,
): ResolvedPostEditVerifier {
  const raw = options.postEditVerifier;
  const enabled = asEnabledFlag(raw, false);
  if (!enabled) {
    return {
      enabled: false,
      maxRepairRounds: DEFAULT_MAX_REPAIR_ROUNDS,
      typecheck: true,
      runTests: true,
      cleanContextCritic: false,
      timeoutMs: DEFAULT_POST_EDIT_TIMEOUT_MS,
    };
  }

  if (raw === true || raw === undefined || typeof raw !== "object") {
    return {
      enabled: true,
      maxRepairRounds: DEFAULT_MAX_REPAIR_ROUNDS,
      typecheck: true,
      runTests: true,
      cleanContextCritic: false,
      timeoutMs: DEFAULT_POST_EDIT_TIMEOUT_MS,
    };
  }

  const opts = raw as AgentToolLoopPostEditVerifierOptions;
  const maxRepairRounds = Math.max(
    0,
    Math.min(8, opts.maxRepairRounds ?? DEFAULT_MAX_REPAIR_ROUNDS),
  );

  return {
    enabled: true,
    maxRepairRounds,
    typecheck: opts.typecheck !== false,
    runTests: opts.runTests !== false,
    ...(opts.testCommand ? { testCommand: opts.testCommand } : {}),
    ...(opts.tscBinPath ? { tscBinPath: opts.tscBinPath } : {}),
    ...(opts.extraReadOnlyBinDirs && opts.extraReadOnlyBinDirs.length > 0
      ? { extraReadOnlyBinDirs: opts.extraReadOnlyBinDirs }
      : {}),
    cleanContextCritic: opts.cleanContextCritic === true,
    timeoutMs: opts.timeoutMs ?? DEFAULT_POST_EDIT_TIMEOUT_MS,
    ...(opts.criticModel ? { criticModel: opts.criticModel } : {}),
    ...(opts.resolveCriticModel
      ? { resolveCriticModel: opts.resolveCriticModel }
      : {}),
    ...(opts.runVerification ? { runVerification: opts.runVerification } : {}),
    ...(opts.reviewDiff ? { reviewDiff: opts.reviewDiff } : {}),
  };
}

export function createPostEditVerifierState(): PostEditVerifierState {
  return { repairRoundsUsed: 0 };
}

/**
 * Whether the hard post-edit gate should run on this stop attempt.
 * Requires: enabled, at least one edit observed, repair budget remaining,
 * and at least one turn remaining after this one for a repair.
 */
export function shouldRunPostEditVerifier(input: {
  enabled: boolean;
  editCount: number;
  repairRoundsUsed: number;
  maxRepairRounds: number;
  turn: number;
  maxTurns: number;
  toolCallCount: number;
}): boolean {
  if (!input.enabled) return false;
  if (input.toolCallCount > 0) return false;
  if (input.editCount <= 0) return false;
  // Always run the gate once when stopping after edits — even if repair
  // budget is exhausted we still record the report; callers decide whether
  // to inject a repair or exit. Here we only gate "should invoke".
  return true;
}

export function canInjectPostEditRepair(input: {
  repairRoundsUsed: number;
  maxRepairRounds: number;
  turn: number;
  maxTurns: number;
}): boolean {
  if (input.repairRoundsUsed >= input.maxRepairRounds) return false;
  return input.turn < input.maxTurns;
}
