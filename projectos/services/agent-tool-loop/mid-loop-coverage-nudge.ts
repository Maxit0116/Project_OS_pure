/**
 * X14 — Mid-loop requirement-coverage gap nudge.
 *
 * In addition to the end-of-run completion gate (X9-A), trigger a concise,
 * non-coercive coverage-gap hint mid-loop when repeated verification
 * failures, oscillation, or dead-end circuit-breakers fire AND one or more
 * existing repo files referenced by the prompt remain untouched. Include
 * the most recent assertion expected-vs-actual mismatch when present.
 * Cap at 2 mid-loop hints per run so it never spams or hurts passing tasks.
 */

import {
  REQUIREMENT_COVERAGE_MARKER,
  extractRequiredExistingFiles,
  formatRequirementCoverageGapMessage,
  listBashWriteReconciledPaths,
  type RequirementCoverageGateState,
} from "./requirement-coverage-gate.js";
import { extractAssertionDiff } from "./assertion-diff-hypothesis-pivot.js";

/** Hard cap for mid-loop coverage-gap hints (independent of end-of-run). */
export const MID_LOOP_COVERAGE_NUDGE_LIMIT = 2;

export const MID_LOOP_COVERAGE_MARKER = "[MID_LOOP_COVERAGE_GAP]";

export interface MidLoopCoverageNudgeState {
  nudgesTriggered: number;
  lastMissingFingerprint: string | null;
}

export function createMidLoopCoverageNudgeState(): MidLoopCoverageNudgeState {
  return {
    nudgesTriggered: 0,
    lastMissingFingerprint: null,
  };
}

function normalizeRel(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//u, "").trim();
}

function fingerprintMissing(missing: readonly string[]): string {
  return missing.slice().sort().join("\0");
}

/**
 * Trigger conditions for a mid-loop coverage-gap hint. Callers pass the
 * boolean OR of dead-end / oscillation / repeated-verification signals.
 */
export function shouldConsiderMidLoopCoverageNudge(input: {
  state: MidLoopCoverageNudgeState;
  /** True when dead-end breaker, oscillation, or repeated verify failures fired. */
  pressureSignal: boolean;
  maxNudges?: number;
}): boolean {
  if (!input.pressureSignal) return false;
  const max = Math.max(
    1,
    Math.min(4, input.maxNudges ?? MID_LOOP_COVERAGE_NUDGE_LIMIT),
  );
  return input.state.nudgesTriggered < max;
}

export function formatMidLoopCoverageGapMessage(input: {
  missing: readonly string[];
  assertionSummary?: string | null;
}): string {
  const base = formatRequirementCoverageGapMessage(input.missing).replace(
    REQUIREMENT_COVERAGE_MARKER,
    MID_LOOP_COVERAGE_MARKER,
  );
  const assertion = (input.assertionSummary ?? "").trim();
  if (!assertion) {
    return (
      `${base} Mid-loop hint only — keep iterating on the untouched ` +
      `deliverable(s); do not treat this as a hard stop.`
    );
  }
  return (
    `${base} Recent assertion mismatch: ${assertion}. Mid-loop hint only — ` +
    `inspect the untouched deliverable(s) before another verify spin.`
  );
}

/**
 * Evaluate a mid-loop coverage-gap nudge. Returns null when every required
 * existing file was already touched, pressure is absent, or the nudge
 * budget is exhausted.
 */
export function evaluateMidLoopCoverageNudge(input: {
  userPrompt: string;
  workspaceRoot: string;
  state: MidLoopCoverageNudgeState;
  /** Optional shared end-of-run gate state (not mutated here). */
  endOfRunState?: RequirementCoverageGateState;
  editedFiles?: ReadonlySet<string> | readonly string[];
  pressureSignal: boolean;
  /** Most recent failing verification / assertion output blob. */
  recentFailingOutput?: string;
  maxNudges?: number;
  isCodingTask?: boolean;
}): {
  message: string;
  missing: string[];
  required: string[];
  assertionSummary: string | null;
} | null {
  if (input.isCodingTask === false) return null;
  if (
    !shouldConsiderMidLoopCoverageNudge({
      state: input.state,
      pressureSignal: input.pressureSignal,
      ...(input.maxNudges !== undefined ? { maxNudges: input.maxNudges } : {}),
    })
  ) {
    return null;
  }

  const required = extractRequiredExistingFiles(
    input.userPrompt,
    input.workspaceRoot,
  );
  if (required.length === 0) return null;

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
  for (const p of listBashWriteReconciledPaths(input.workspaceRoot)) add(p);

  const missing = required.filter((p) => !modified.has(p));
  if (missing.length === 0) return null;

  const fp = fingerprintMissing(missing);
  // Soft de-dupe: allow a second nudge only when the missing set changed OR
  // we still have budget and pressure continues (cap still applies).
  if (
    input.state.lastMissingFingerprint === fp &&
    input.state.nudgesTriggered >=
      Math.max(1, Math.min(4, input.maxNudges ?? MID_LOOP_COVERAGE_NUDGE_LIMIT))
  ) {
    return null;
  }

  let assertionSummary: string | null = null;
  const blob = (input.recentFailingOutput ?? "").trim();
  if (blob) {
    const diff = extractAssertionDiff(blob);
    assertionSummary = diff.summary || null;
  }

  input.state.nudgesTriggered += 1;
  input.state.lastMissingFingerprint = fp;

  return {
    message: formatMidLoopCoverageGapMessage({
      missing,
      assertionSummary,
    }),
    missing,
    required,
    assertionSummary,
  };
}

export function midLoopCoverageNudgeEvent(input: {
  turn: number;
  timestamp: string;
  nudgeIndex: number;
  missing: readonly string[];
}): {
  kind: "mid_loop_coverage_gap";
  turn: number;
  timestamp: string;
  nudgeIndex: number;
  missing: string[];
} {
  return {
    kind: "mid_loop_coverage_gap",
    turn: input.turn,
    timestamp: input.timestamp,
    nudgeIndex: input.nudgeIndex,
    missing: [...input.missing],
  };
}
