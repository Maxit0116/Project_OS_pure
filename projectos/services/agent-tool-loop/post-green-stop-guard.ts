/**
 * X10-A — Post-Green Stop Guard & Regression Auto-Restore.
 *
 * Latches a clean "last green" marker only when:
 *   1. The project's primary/official verification command succeeds
 *      (`exitCode === 0`), AND
 *   2. Requirement coverage is already satisfied (every required existing
 *      file has been modified).
 *
 * If the agent then performs post-green edits or ad-hoc test loops that
 * regress / hang, emit a crisp steering warning and optionally restore the
 * last-green snapshot via an injectable hook.
 *
 * Zero false positives when requirement coverage is incomplete — unfinished
 * deliverables must still be completed before the guard latches or steers.
 */

import {
  extractRequiredExistingFiles,
  listBashWriteReconciledPaths,
} from "./requirement-coverage-gate.js";
import { looksLikeVerificationCommand } from "./watchdog/dead-end-circuit-breaker.js";

export const POST_GREEN_STOP_MARKER = "[POST_GREEN_STOP_GUARD]";

export const POST_GREEN_STOP_WARNING =
  "Official verification already passed; avoid destructive post-green " +
  "rewrites or restore the last green checkpoint";

/** Cap steering warnings so we never spam the KV-adjacent trailing stream. */
export const POST_GREEN_STOP_WARNING_LIMIT = 2;

export interface PostGreenSnapshotHandle {
  id: string;
  /** Opaque backend tag (git-snapshot, rollback-tree, test-double, …). */
  backend?: string;
}

export type PostGreenCaptureSnapshotFn = (input: {
  workspaceRoot: string;
  label: string;
}) => PostGreenSnapshotHandle | null | Promise<PostGreenSnapshotHandle | null>;

export type PostGreenRestoreSnapshotFn = (input: {
  workspaceRoot: string;
  snapshot: PostGreenSnapshotHandle;
}) => boolean | Promise<boolean>;

export interface PostGreenStopGuardState {
  /** True once official verify exited 0 AND coverage was satisfied. */
  latchedGreen: boolean;
  /** Turn index when green was latched (1-based loop turn). */
  latchedAtTurn: number | null;
  /** Command string that produced the green latch. */
  latchedCommand: string | null;
  /** Last-green snapshot handle for optional auto-restore. */
  lastGreenSnapshot: PostGreenSnapshotHandle | null;
  /** Post-green source edits observed after the latch. */
  postGreenEdits: number;
  /** Post-green ad-hoc / official regressions (non-zero exits / hangs). */
  postGreenRegressions: number;
  /** Post-green hang detections. */
  postGreenHangs: number;
  /** Steering warnings already injected. */
  warningsTriggered: number;
  /** Successful restores of the last-green snapshot. */
  restoresTriggered: number;
  /** Whether auto-restore is armed for this run. */
  autoRestoreEnabled: boolean;
}

export function createPostGreenStopGuardState(
  options: { autoRestore?: boolean } = {},
): PostGreenStopGuardState {
  return {
    latchedGreen: false,
    latchedAtTurn: null,
    latchedCommand: null,
    lastGreenSnapshot: null,
    postGreenEdits: 0,
    postGreenRegressions: 0,
    postGreenHangs: 0,
    warningsTriggered: 0,
    restoresTriggered: 0,
    autoRestoreEnabled: options.autoRestore === true,
  };
}

function normalizeRel(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//u, "").trim();
}

/**
 * True when every required existing file (from the prompt) appears in the
 * modified set. Returns true (vacuously) when the prompt has no required
 * existing-file deliverables — those tasks may still latch green from
 * official verification alone.
 */
export function isRequirementCoverageSatisfied(input: {
  userPrompt: string;
  workspaceRoot: string;
  editedFiles?: ReadonlySet<string> | readonly string[];
  /** Optional precomputed git-diff / porcelain paths. */
  reconciledPaths?: readonly string[];
}): boolean {
  const required = extractRequiredExistingFiles(
    input.userPrompt,
    input.workspaceRoot,
  );
  if (required.length === 0) return true;

  const modified = new Set<string>();
  const add = (rel: string): void => {
    const p = normalizeRel(rel);
    if (p) modified.add(p);
  };
  if (input.editedFiles instanceof Set) {
    for (const p of input.editedFiles) add(p);
  } else if (Array.isArray(input.editedFiles)) {
    for (const p of input.editedFiles) add(p);
  }
  const reconciled =
    input.reconciledPaths ??
    listBashWriteReconciledPaths(input.workspaceRoot);
  for (const p of reconciled) add(p);

  return required.every((p) => modified.has(p));
}

export function formatPostGreenStopWarning(options?: {
  restoreAvailable?: boolean;
}): string {
  const restoreHint =
    options?.restoreAvailable === true
      ? " A last-green checkpoint is available to restore."
      : "";
  return `${POST_GREEN_STOP_MARKER} ${POST_GREEN_STOP_WARNING}.${restoreHint}`.trim();
}

export function postGreenStopGuardEvent(input: {
  turn: number;
  timestamp: string;
  warningIndex: number;
  restored: boolean;
}): {
  kind: "post_green_stop_guard";
  turn: number;
  timestamp: string;
  warningIndex: number;
  restored: boolean;
} {
  return {
    kind: "post_green_stop_guard",
    turn: input.turn,
    timestamp: input.timestamp,
    warningIndex: input.warningIndex,
    restored: input.restored,
  };
}

/**
 * Latch last-green when official verification exits 0 AND coverage is
 * already satisfied. Never latches while required deliverables remain.
 */
export async function observeOfficialVerificationGreen(input: {
  state: PostGreenStopGuardState;
  command: string;
  exitCode: number | null | undefined;
  turn: number;
  coverageSatisfied: boolean;
  workspaceRoot: string;
  captureSnapshot?: PostGreenCaptureSnapshotFn;
}): Promise<boolean> {
  if (input.state.latchedGreen) {
    // Already green — a fresh official pass refreshes the snapshot only when
    // coverage is still satisfied (no post-green regression in progress).
    if (
      input.exitCode === 0 &&
      input.coverageSatisfied &&
      looksLikeVerificationCommand(input.command) &&
      input.captureSnapshot &&
      input.state.postGreenRegressions === 0 &&
      input.state.postGreenHangs === 0
    ) {
      try {
        const snap = await input.captureSnapshot({
          workspaceRoot: input.workspaceRoot,
          label: `post-green-refresh-t${input.turn}`,
        });
        if (snap) input.state.lastGreenSnapshot = snap;
      } catch {
        // Best-effort snapshot refresh.
      }
    }
    return false;
  }

  if (input.exitCode !== 0) return false;
  if (!looksLikeVerificationCommand(input.command)) return false;
  // Critical: do NOT latch while required files remain untouched.
  if (!input.coverageSatisfied) return false;

  input.state.latchedGreen = true;
  input.state.latchedAtTurn = input.turn;
  input.state.latchedCommand = input.command;

  if (input.captureSnapshot) {
    try {
      const snap = await input.captureSnapshot({
        workspaceRoot: input.workspaceRoot,
        label: `post-green-t${input.turn}`,
      });
      if (snap) input.state.lastGreenSnapshot = snap;
    } catch {
      // Snapshot is optional — latch still holds.
    }
  }
  return true;
}

/** Record a source edit after green was latched. */
export function observePostGreenEdit(state: PostGreenStopGuardState): void {
  if (!state.latchedGreen) return;
  state.postGreenEdits += 1;
}

/**
 * Record a post-green regression (failed official/ad-hoc verify) or hang.
 * Only counts once green is latched.
 */
export function observePostGreenRegression(input: {
  state: PostGreenStopGuardState;
  hang?: boolean;
}): void {
  if (!input.state.latchedGreen) return;
  if (input.hang) {
    input.state.postGreenHangs += 1;
  } else {
    input.state.postGreenRegressions += 1;
  }
}

/**
 * Evaluate whether to emit the post-green steering warning.
 *
 * Triggers when latched green AND (post-green edit + regression/hang), or
 * a hang/regression after any post-green tinkering. Returns null when
 * coverage was never latched (zero false positives on unfinished work).
 */
export function evaluatePostGreenStopGuard(input: {
  state: PostGreenStopGuardState;
  maxWarnings?: number;
}): { message: string; shouldRestore: boolean } | null {
  const { state } = input;
  if (!state.latchedGreen) return null;

  const max = Math.max(
    1,
    Math.min(4, input.maxWarnings ?? POST_GREEN_STOP_WARNING_LIMIT),
  );
  if (state.warningsTriggered >= max) return null;

  const destructive =
    state.postGreenRegressions > 0 || state.postGreenHangs > 0;
  const tinkering = state.postGreenEdits > 0;
  // Warn when post-green edits caused a regression/hang, OR when a hang /
  // regression lands after green without needing a counted edit (e.g. bash
  // rewrite that hung the official suite).
  if (!destructive && !tinkering) return null;
  if (!destructive && tinkering) {
    // Edits alone are not enough — agent may be polishing. Wait for a
    // regression or hang signal before steering.
    return null;
  }

  state.warningsTriggered += 1;
  const restoreAvailable =
    state.autoRestoreEnabled && state.lastGreenSnapshot !== null;
  return {
    message: formatPostGreenStopWarning({ restoreAvailable }),
    shouldRestore: restoreAvailable,
  };
}

/**
 * Optionally restore the last-green snapshot via the injectable hook.
 * Returns true when a restore actually ran.
 */
export async function maybeRestoreLastGreenSnapshot(input: {
  state: PostGreenStopGuardState;
  workspaceRoot: string;
  restoreSnapshot?: PostGreenRestoreSnapshotFn;
}): Promise<boolean> {
  const { state } = input;
  if (!state.autoRestoreEnabled) return false;
  if (!state.lastGreenSnapshot) return false;
  if (!input.restoreSnapshot) return false;

  try {
    const ok = await input.restoreSnapshot({
      workspaceRoot: input.workspaceRoot,
      snapshot: state.lastGreenSnapshot,
    });
    if (ok) {
      state.restoresTriggered += 1;
      // After a successful restore, clear the regression counters so the
      // agent can conclude from the restored green tree.
      state.postGreenRegressions = 0;
      state.postGreenHangs = 0;
      state.postGreenEdits = 0;
      return true;
    }
  } catch {
    // Restore is best-effort.
  }
  return false;
}
