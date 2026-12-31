/**
 * Opt-in V8-2 / V11-1 postEditVerifier hook resolution for AgentToolLoopOptions.
 *
 * V11-1: gate runs whenever the workspace changed — edit_file / write_file
 * fileDiffs, OR git status --porcelain dirty (bash / external mutations).
 * Default repair budget is 1 pass.
 */

import type { AgentToolLoopOptions } from "../types.js";
import type {
  AgentToolLoopPostEditVerifierOptions,
  PostEditVerifierState,
  ResolvedPostEditVerifier,
} from "./types.js";

/** V11-1: one repair pass by default (was 2). */
export const DEFAULT_MAX_REPAIR_ROUNDS = 1;
export const DEFAULT_POST_EDIT_TIMEOUT_MS = 15_000;

/** Tools that definitely mutate workspace files when they succeed. */
export const WORKSPACE_EDIT_TOOL_NAMES = new Set([
  "edit_file",
  "write_file",
  "edit_patch",
  "multi_file_patch",
  "patch_edit",
  "refactor_symbol",
  "apply_patch",
]);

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
      specVerifier: false,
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
      // V21: SPEC/contract verifier on by default whenever DiffVerifier is armed.
      specVerifier: true,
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
    specVerifier: opts.specVerifier !== false,
    timeoutMs: opts.timeoutMs ?? DEFAULT_POST_EDIT_TIMEOUT_MS,
    ...(opts.criticModel ? { criticModel: opts.criticModel } : {}),
    ...(opts.resolveCriticModel
      ? { resolveCriticModel: opts.resolveCriticModel }
      : {}),
    ...(opts.runVerification ? { runVerification: opts.runVerification } : {}),
    ...(opts.reviewDiff ? { reviewDiff: opts.reviewDiff } : {}),
    ...(opts.specReviewer ? { specReviewer: opts.specReviewer } : {}),
  };
}

export function createPostEditVerifierState(): PostEditVerifierState {
  return { repairRoundsUsed: 0 };
}

/**
 * Whether the hard post-edit gate should run on this stop attempt.
 *
 * V11-1: require enabled + final (no tool calls) + ANY workspace change
 * signal — discipline editCount, explicit workspaceChanged (git dirty /
 * edit tools / fileDiffs). Repair budget does not suppress the check;
 * callers decide whether to inject a repair.
 */
export function shouldRunPostEditVerifier(input: {
  enabled: boolean;
  editCount: number;
  /** True when git porcelain / edit tools / fileDiffs indicate mutation. */
  workspaceChanged?: boolean;
  repairRoundsUsed: number;
  maxRepairRounds: number;
  turn: number;
  maxTurns: number;
  toolCallCount: number;
}): boolean {
  if (!input.enabled) return false;
  if (input.toolCallCount > 0) return false;
  const changed =
    input.editCount > 0 || input.workspaceChanged === true;
  if (!changed) return false;
  return true;
}

export function isWorkspaceEditToolName(name: string): boolean {
  return WORKSPACE_EDIT_TOOL_NAMES.has(name);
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
