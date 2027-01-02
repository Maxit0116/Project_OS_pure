/**
 * X14 — Last-green workspace snapshot & safe rollback + post-green ad-hoc nudge.
 *
 * Distinct from X10's coverage-gated post-green stop latch:
 *   1. Whenever an official verification command succeeds (`exitCode === 0`),
 *      record a lightweight `lastGreenSnapshot` (even if requirement coverage
 *      is still incomplete).
 *   2. If the run later terminates via timeout / abort / `max_turns` and the
 *      workspace was dirtied after green, restore that snapshot before
 *      returning the final result.
 *   3. Once official verification has already passed (`hasPassedVerification`),
 *      a subsequent ad-hoc / probe failure or timeout injects a brief 1-line
 *      nudge reminding the agent to wrap up rather than destabilize the
 *      passing code.
 */

import { looksLikeVerificationCommand } from "./watchdog/dead-end-circuit-breaker.js";
import type {
  PostGreenCaptureSnapshotFn,
  PostGreenRestoreSnapshotFn,
  PostGreenSnapshotHandle,
} from "./post-green-stop-guard.js";

export const LAST_GREEN_RECOVERY_MARKER = "[LAST_GREEN_RECOVERY]";
export const POST_GREEN_ADHOC_NUDGE_MARKER = "[POST_GREEN_ADHOC_NUDGE]";

export const POST_GREEN_ADHOC_NUDGE =
  "Official verification already passed; wrap up rather than destabilizing " +
  "the passing code with further ad-hoc / probe failures.";

/** Cap post-green ad-hoc failure nudges so we never spam. */
export const POST_GREEN_ADHOC_NUDGE_LIMIT = 2;

/** Terminal stop reasons that trigger last-green restore. */
export const LAST_GREEN_TERMINAL_RESTORE_REASONS = [
  "aborted",
  "wall_clock",
  "max_turns",
  "max_tool_calls",
  "timeout_or_hang",
] as const;

export type LastGreenTerminalRestoreReason =
  (typeof LAST_GREEN_TERMINAL_RESTORE_REASONS)[number];

export interface LastGreenRecoveryState {
  /** True once any official verification exited 0 this run. */
  hasPassedVerification: boolean;
  /** Command that first / most recently produced a green pass. */
  lastGreenCommand: string | null;
  /** Turn index of the most recent green pass (1-based). */
  lastGreenTurn: number | null;
  /** Lightweight snapshot handle of the last green workspace. */
  lastGreenSnapshot: PostGreenSnapshotHandle | null;
  /** Source edits / mutations observed after the last green snapshot. */
  dirtiedAfterGreen: boolean;
  /** Post-green ad-hoc / probe failure nudges already injected. */
  adhocNudgesTriggered: number;
  /** Successful terminal restores of the last-green snapshot. */
  terminalRestoresTriggered: number;
  /** Whether terminal auto-restore is armed for this run. */
  autoRestoreEnabled: boolean;
}

export function createLastGreenRecoveryState(
  options: { autoRestore?: boolean } = {},
): LastGreenRecoveryState {
  return {
    hasPassedVerification: false,
    lastGreenCommand: null,
    lastGreenTurn: null,
    lastGreenSnapshot: null,
    dirtiedAfterGreen: false,
    adhocNudgesTriggered: 0,
    terminalRestoresTriggered: 0,
    autoRestoreEnabled: options.autoRestore !== false,
  };
}

/**
 * Record a green official verification + optional snapshot capture.
 * Always updates `hasPassedVerification` on exit 0 official verify —
 * independent of requirement-coverage latching.
 */
export async function observeLastGreenVerification(input: {
  state: LastGreenRecoveryState;
  command: string;
  exitCode: number | null | undefined;
  turn: number;
  workspaceRoot: string;
  captureSnapshot?: PostGreenCaptureSnapshotFn;
}): Promise<boolean> {
  if (input.exitCode !== 0) return false;
  if (!looksLikeVerificationCommand(input.command)) return false;

  input.state.hasPassedVerification = true;
  input.state.lastGreenCommand = input.command;
  input.state.lastGreenTurn = input.turn;
  // A fresh green pass clears the dirty flag — the snapshot is current.
  input.state.dirtiedAfterGreen = false;

  if (input.captureSnapshot) {
    try {
      const snap = await input.captureSnapshot({
        workspaceRoot: input.workspaceRoot,
        label: `last-green-t${input.turn}`,
      });
      if (snap) input.state.lastGreenSnapshot = snap;
    } catch {
      // Snapshot is best-effort; hasPassedVerification still holds.
    }
  }
  return true;
}

/** Mark that the workspace was mutated after the last green snapshot. */
export function observeDirtiedAfterGreen(state: LastGreenRecoveryState): void {
  if (!state.hasPassedVerification) return;
  state.dirtiedAfterGreen = true;
}

/**
 * True for non-official bash/probe commands (ad-hoc stress scripts, cat,
 * node -e, /tmp runners, etc.). Official verification failures are handled
 * elsewhere and should not fire the wrap-up nudge.
 */
export function looksLikeAdHocOrProbeCommand(command: string): boolean {
  const c = command.trim();
  if (!c) return false;
  if (looksLikeVerificationCommand(c)) return false;
  return true;
}

export function formatPostGreenAdHocNudge(): string {
  return `${POST_GREEN_ADHOC_NUDGE_MARKER} ${POST_GREEN_ADHOC_NUDGE}`;
}

/**
 * Once official verification has already passed, a subsequent ad-hoc / probe
 * failure or timeout yields a brief wrap-up nudge (capped).
 */
export function evaluatePostGreenAdHocFailureNudge(input: {
  state: LastGreenRecoveryState;
  command: string;
  failedOrTimedOut: boolean;
  maxNudges?: number;
}): string | null {
  const { state } = input;
  if (!state.hasPassedVerification) return null;
  if (!input.failedOrTimedOut) return null;
  if (!looksLikeAdHocOrProbeCommand(input.command)) return null;

  const max = Math.max(
    1,
    Math.min(4, input.maxNudges ?? POST_GREEN_ADHOC_NUDGE_LIMIT),
  );
  if (state.adhocNudgesTriggered >= max) return null;

  state.adhocNudgesTriggered += 1;
  return formatPostGreenAdHocNudge();
}

export function isLastGreenTerminalRestoreReason(
  reason: string | null | undefined,
): reason is LastGreenTerminalRestoreReason {
  if (!reason) return false;
  return (LAST_GREEN_TERMINAL_RESTORE_REASONS as readonly string[]).includes(
    reason,
  );
}

/**
 * On timeout / abort / max_turns, restore the last-green snapshot when the
 * workspace was dirtied after green (or caller asserts it no longer passes).
 */
export async function maybeRestoreLastGreenOnTerminal(input: {
  state: LastGreenRecoveryState;
  stopReason: string | null | undefined;
  workspaceRoot: string;
  /** When true, caller already determined the final workspace fails. */
  finalWorkspaceFails?: boolean;
  restoreSnapshot?: PostGreenRestoreSnapshotFn;
}): Promise<boolean> {
  const { state } = input;
  if (!state.autoRestoreEnabled) return false;
  if (!state.hasPassedVerification) return false;
  if (!state.lastGreenSnapshot) return false;
  if (!input.restoreSnapshot) return false;
  if (!isLastGreenTerminalRestoreReason(input.stopReason)) return false;

  const shouldRestore =
    state.dirtiedAfterGreen || input.finalWorkspaceFails === true;
  if (!shouldRestore) return false;

  try {
    const ok = await input.restoreSnapshot({
      workspaceRoot: input.workspaceRoot,
      snapshot: state.lastGreenSnapshot,
    });
    if (ok) {
      state.terminalRestoresTriggered += 1;
      state.dirtiedAfterGreen = false;
      return true;
    }
  } catch {
    // Restore is best-effort.
  }
  return false;
}

export function lastGreenRecoveryEvent(input: {
  turn: number;
  timestamp: string;
  restored: boolean;
  stopReason: string;
}): {
  kind: "last_green_recovery";
  turn: number;
  timestamp: string;
  restored: boolean;
  stopReason: string;
} {
  return {
    kind: "last_green_recovery",
    turn: input.turn,
    timestamp: input.timestamp,
    restored: input.restored,
    stopReason: input.stopReason,
  };
}
