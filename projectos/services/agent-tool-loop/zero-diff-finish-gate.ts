/**
 * Path C V14-1 — Zero-Diff Finish Gate.
 *
 * When the model attempts to finish (no tool calls) with zero workspace
 * modifications and turns remain, inject one concise nudge so it completes
 * the required edit instead of exiting with an incomplete plan.
 *
 * Opt-in via `AgentToolLoopOptions.zeroDiffFinishGate` (default false) so
 * existing unit tests and `deepseek-baseline` stay untouched.
 */

export const ZERO_DIFF_NUDGE_LIMIT = 1;

export const ZERO_DIFF_FINISH_NUDGE =
  "No source files have been modified yet. Complete the required code fix now " +
  "(use explore_codebase or targeted grep/read_file if you haven't located the " +
  "root cause, then apply the minimal edit with edit_file and verify with tests).";

export interface ZeroDiffFinishGateState {
  /** Paths successfully modified via edit/write tools this run. */
  filesEdited: Set<string>;
  /** Bash (or other) mutations observed without an explicit fileDiff path. */
  bashMutated: boolean;
  /** How many zero-diff finish nudges have been injected (capped). */
  nudgesTriggered: number;
}

export function createZeroDiffFinishGateState(): ZeroDiffFinishGateState {
  return {
    filesEdited: new Set(),
    bashMutated: false,
    nudgesTriggered: 0,
  };
}

export function resolveZeroDiffFinishGate(
  raw: boolean | undefined,
): boolean {
  return raw === true;
}

/**
 * Model attempted a final (no-tool) response with zero files modified,
 * at least one turn remains, and the nudge budget is not exhausted.
 */
export function shouldInjectZeroDiffFinishNudge(input: {
  enabled: boolean;
  state: ZeroDiffFinishGateState;
  turn: number;
  maxTurns: number;
  toolCallCount: number;
  /** True when git-dirty / mtime fingerprint detected workspace mutation. */
  workspaceMutated?: boolean;
  nudgeLimit?: number;
}): boolean {
  if (!input.enabled) return false;
  if (input.toolCallCount > 0) return false;
  const limit = input.nudgeLimit ?? ZERO_DIFF_NUDGE_LIMIT;
  if (input.state.nudgesTriggered >= limit) return false;
  if (input.state.filesEdited.size > 0 || input.state.bashMutated) return false;
  if (input.workspaceMutated === true) return false;
  return input.turn < input.maxTurns;
}

export function markZeroDiffFinishNudgeInjected(
  state: ZeroDiffFinishGateState,
): void {
  state.nudgesTriggered += 1;
}

export function observeEditPathsForZeroDiffGate(
  state: ZeroDiffFinishGateState,
  paths: readonly string[],
): void {
  for (const path of paths) {
    if (path.trim()) state.filesEdited.add(path);
  }
}

export function observeBashMutationForZeroDiffGate(
  state: ZeroDiffFinishGateState,
): void {
  state.bashMutated = true;
}

export function zeroDiffFinishGateEvent(input: {
  turn: number;
  timestamp: string;
  nudgeIndex: number;
}): {
  kind: "zero_diff_finish_gate";
  turn: number;
  timestamp: string;
  nudgeIndex: number;
} {
  return {
    kind: "zero_diff_finish_gate",
    turn: input.turn,
    timestamp: input.timestamp,
    nudgeIndex: input.nudgeIndex,
  };
}
