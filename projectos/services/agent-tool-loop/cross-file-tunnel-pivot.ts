/**
 * X14.1 — Cross-file tunnel-vision anti-thrash pivot.
 *
 * Detects single-file tunnel vision: the agent concentrates ≥3 source edits
 * (edit_file / write_file / bash heredoc mutations) on one file `F` since the
 * last improvement in failing-test count, while ≥2 verification runs still
 * fail with the same or unreduced failure signature. Injects a concise
 * cross-file pivot nudge (capped at 2/run) naming `F`, quoting the assertion
 * diff, listing sibling source files in `dirname(F)`, and instructing the
 * agent to stop patching `F` in place.
 *
 * Also exposes stuck-file + sibling context for clean-context critic /
 * rollback diagnosis enrichment when dead-end rollback or oscillation fires.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { extractAssertionDiff } from "./assertion-diff-hypothesis-pivot.js";
import { fingerprintTestFailureOutput } from "../harness/bash-test-watchdog.js";
import { parseFailedTestCount } from "../harness/tool-result.js";

export const CROSS_FILE_TUNNEL_PIVOT_MARKER = "[CROSS_FILE_TUNNEL_PIVOT]";

/** Hard cap — never spam the trailing stream. */
export const CROSS_FILE_TUNNEL_PIVOT_LIMIT = 2;

/** Minimum concentrated edits on one file before a pivot is eligible. */
export const CROSS_FILE_TUNNEL_MIN_EDITS = 3;

/** Minimum unimproved / same-signature verification failures. */
export const CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS = 2;

/** Soft character budget (~220 tokens). */
export const CROSS_FILE_TUNNEL_PIVOT_MAX_CHARS = 220 * 4;

const SOURCE_EXT_RE =
  /\.(?:[cm]?[jt]sx?|mjs|cjs|py|java|go|rs)$/i;

const SKIP_DIR_NAMES = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".git",
  ".cache",
  "__tests__",
  "__fixtures__",
  "fixtures",
  "testdata",
  "test-data",
]);

export interface CrossFileTunnelPivotState {
  pivotsInjected: number;
  /** Edits per path since the last failing-test-count improvement. */
  editsSinceImprovement: Map<string, number>;
  /** Path currently receiving consecutive single-file edits. */
  tunnelPath: string | null;
  /** Consecutive edits on `tunnelPath` (resets when another file is edited). */
  consecutiveEditsOnTunnel: number;
  /** Verification failures with same/unreduced failure since last improvement. */
  unimprovedVerificationRuns: number;
  /** Lowest failing-test count observed in the current window (null = unknown). */
  bestFailingTestCount: number | null;
  /** Fingerprint of the last failing verification output. */
  lastFailureSignature: string | null;
  /** Last failing verification / assertion output blob. */
  lastFailingOutput: string;
  /** True once the tunnel thresholds are met (even before a nudge fires). */
  stuckOnSingleFile: boolean;
}

export function createCrossFileTunnelPivotState(): CrossFileTunnelPivotState {
  return {
    pivotsInjected: 0,
    editsSinceImprovement: new Map(),
    tunnelPath: null,
    consecutiveEditsOnTunnel: 0,
    unimprovedVerificationRuns: 0,
    bestFailingTestCount: null,
    lastFailureSignature: null,
    lastFailingOutput: "",
    stuckOnSingleFile: false,
  };
}

function normalizeRelPath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\.\//u, "");
}

function isSourcePath(path: string): boolean {
  const rel = normalizeRelPath(path);
  if (!rel || !SOURCE_EXT_RE.test(rel)) return false;
  const parts = rel.split("/");
  if (parts.some((p) => SKIP_DIR_NAMES.has(p))) return false;
  // Exclude common test file naming patterns.
  if (/\.(?:test|spec)\./i.test(rel)) return false;
  if (/(?:^|\/)tests?\//i.test(rel)) return false;
  return true;
}

function clip(value: string, max: number): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1)}…`;
}

function resetEditWindow(state: CrossFileTunnelPivotState): void {
  state.editsSinceImprovement.clear();
  state.tunnelPath = null;
  state.consecutiveEditsOnTunnel = 0;
  state.unimprovedVerificationRuns = 0;
  state.lastFailureSignature = null;
  state.stuckOnSingleFile = false;
  // Keep lastFailingOutput for critic enrichment; clear only on green.
}

function refreshStuckFlag(state: CrossFileTunnelPivotState): void {
  state.stuckOnSingleFile =
    state.tunnelPath !== null &&
    state.consecutiveEditsOnTunnel >= CROSS_FILE_TUNNEL_MIN_EDITS &&
    state.unimprovedVerificationRuns >=
      CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS;
}

/**
 * Record one or more source-file mutations (edit_file / write_file / bash).
 * Editing a different file resets the consecutive single-file streak.
 */
export function observeCrossFileTunnelEdits(input: {
  state: CrossFileTunnelPivotState;
  paths: readonly string[];
}): void {
  const { state } = input;
  const sourcePaths = [
    ...new Set(
      input.paths.map(normalizeRelPath).filter((p) => p && isSourcePath(p)),
    ),
  ];
  if (sourcePaths.length === 0) return;

  // Multi-file edit in one observation → leave the single-file tunnel.
  if (sourcePaths.length > 1) {
    for (const path of sourcePaths) {
      state.editsSinceImprovement.set(
        path,
        (state.editsSinceImprovement.get(path) ?? 0) + 1,
      );
    }
    state.tunnelPath = null;
    state.consecutiveEditsOnTunnel = 0;
    state.stuckOnSingleFile = false;
    return;
  }

  const path = sourcePaths[0]!;
  state.editsSinceImprovement.set(
    path,
    (state.editsSinceImprovement.get(path) ?? 0) + 1,
  );

  if (state.tunnelPath === path) {
    state.consecutiveEditsOnTunnel += 1;
  } else {
    // Another file edited → streak resets onto the new file.
    state.tunnelPath = path;
    state.consecutiveEditsOnTunnel = 1;
    state.stuckOnSingleFile = false;
  }
  refreshStuckFlag(state);
}

/**
 * Observe a verification / test-check command result. Improvement in failing
 * test count (or a green pass) resets the edit window.
 */
export function observeCrossFileTunnelVerification(input: {
  state: CrossFileTunnelPivotState;
  ok: boolean;
  output?: string;
}): void {
  const { state } = input;
  const blob = (input.output ?? "").trim();

  if (input.ok) {
    state.bestFailingTestCount = 0;
    state.lastFailingOutput = "";
    resetEditWindow(state);
    return;
  }

  if (blob) {
    state.lastFailingOutput = blob.slice(0, 4_000);
  }

  const failedCount = blob ? parseFailedTestCount(blob) : null;
  const signature = blob ? fingerprintTestFailureOutput(blob) : null;

  // Improvement: fewer failing tests than the best observed this window.
  if (
    failedCount !== null &&
    state.bestFailingTestCount !== null &&
    failedCount < state.bestFailingTestCount
  ) {
    state.bestFailingTestCount = failedCount;
    resetEditWindow(state);
    // Keep the improved baseline so a later regression can re-arm.
    state.bestFailingTestCount = failedCount;
    if (blob) state.lastFailingOutput = blob.slice(0, 4_000);
    if (signature) state.lastFailureSignature = signature;
    return;
  }

  if (failedCount !== null) {
    if (
      state.bestFailingTestCount === null ||
      failedCount < state.bestFailingTestCount
    ) {
      state.bestFailingTestCount = failedCount;
    }
  }

  const sameOrUnreduced =
    signature !== null &&
    (state.lastFailureSignature === null ||
      signature === state.lastFailureSignature ||
      failedCount === null ||
      state.bestFailingTestCount === null ||
      failedCount >= state.bestFailingTestCount);

  if (sameOrUnreduced) {
    state.unimprovedVerificationRuns += 1;
    if (signature) state.lastFailureSignature = signature;
  } else if (signature) {
    // Different failure but not an improvement in count — still unimproved.
    state.unimprovedVerificationRuns += 1;
    state.lastFailureSignature = signature;
  } else {
    state.unimprovedVerificationRuns += 1;
  }

  refreshStuckFlag(state);
}

/**
 * List sibling source files in `dirname(filePath)` (same directory only).
 * Excludes tests / fixtures / node_modules and the stuck file itself.
 */
export function listSiblingSourceFiles(input: {
  workspaceRoot: string;
  filePath: string;
  maxFiles?: number;
}): string[] {
  const max = Math.max(1, Math.min(16, input.maxFiles ?? 8));
  const rel = normalizeRelPath(input.filePath);
  if (!rel) return [];
  const root = resolve(input.workspaceRoot);
  const absFile = resolve(join(root, rel));
  if (!absFile.startsWith(root)) return [];
  const dirAbs = dirname(absFile);
  const dirRel = normalizeRelPath(dirname(rel));
  if (!existsSync(dirAbs)) return [];

  let entries: string[] = [];
  try {
    entries = readdirSync(dirAbs);
  } catch {
    return [];
  }

  const siblings: string[] = [];
  for (const name of entries.sort()) {
    if (siblings.length >= max) break;
    if (!name || name.startsWith(".")) continue;
    if (SKIP_DIR_NAMES.has(name)) continue;
    const childAbs = join(dirAbs, name);
    try {
      const st = statSync(childAbs);
      if (!st.isFile()) continue;
    } catch {
      continue;
    }
    if (!SOURCE_EXT_RE.test(name)) continue;
    if (/\.(?:test|spec)\./i.test(name)) continue;
    const childRel = dirRel ? `${dirRel}/${name}` : name;
    if (normalizeRelPath(childRel) === rel) continue;
    siblings.push(normalizeRelPath(childRel));
  }
  return siblings;
}

export function formatCrossFileTunnelPivotHint(input: {
  stuckPath: string;
  consecutiveEdits: number;
  siblings: readonly string[];
  failingOutput?: string;
}): string {
  const assertion = extractAssertionDiff(input.failingOutput ?? "");
  const assertionLine =
    assertion.expected !== null || assertion.received !== null
      ? `Failing assertion: expected=${JSON.stringify(assertion.expected ?? "?")} received=${JSON.stringify(assertion.received ?? "?")}${assertion.failLocation ? ` at ${assertion.failLocation}` : ""}.`
      : `Failing assertion: ${clip(assertion.summary || "(no assertion captured)", 180)}`;

  const siblingLine =
    input.siblings.length > 0
      ? `Sibling source files in same directory: ${input.siblings
          .slice(0, 8)
          .map((p) => `\`${p}\``)
          .join(", ")}.`
      : "No sibling source files found beside the stuck file — inspect callers/importers across the package boundary.";

  const body = [
    `${CROSS_FILE_TUNNEL_PIVOT_MARKER} Single-file tunnel vision on \`${input.stuckPath}\` ` +
      `(${input.consecutiveEdits} consecutive edits) while the same verification keeps failing.`,
    assertionLine,
    siblingLine,
    `STOP patching \`${input.stuckPath}\` in place. Inspect the sibling contract/caller files, ` +
      `redesign the shared invariant across files, or revert \`${input.stuckPath}\` to the last ` +
      `working baseline before trying a different design.`,
  ].join(" ");

  if (body.length <= CROSS_FILE_TUNNEL_PIVOT_MAX_CHARS) return body;
  return `${body.slice(0, CROSS_FILE_TUNNEL_PIVOT_MAX_CHARS - 1)}…`;
}

/**
 * Evaluate whether to inject a cross-file tunnel pivot. Mutates state when
 * a nudge is emitted (increments pivotsInjected).
 */
export function evaluateCrossFileTunnelPivot(input: {
  state: CrossFileTunnelPivotState;
  workspaceRoot: string;
  maxPivots?: number;
}): {
  message: string;
  stuckPath: string;
  siblings: string[];
  consecutiveEdits: number;
} | null {
  const { state } = input;
  const max = Math.max(
    1,
    Math.min(4, input.maxPivots ?? CROSS_FILE_TUNNEL_PIVOT_LIMIT),
  );
  if (state.pivotsInjected >= max) return null;

  const stuckPath = state.tunnelPath;
  if (!stuckPath) return null;
  if (state.consecutiveEditsOnTunnel < CROSS_FILE_TUNNEL_MIN_EDITS) return null;
  if (
    state.unimprovedVerificationRuns <
    CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS
  ) {
    return null;
  }

  // Prefer the path with the most edits in the window when it matches the
  // consecutive tunnel (guards against stale tunnelPath after odd resets).
  let dominant = stuckPath;
  let dominantEdits = state.editsSinceImprovement.get(stuckPath) ?? 0;
  for (const [path, count] of state.editsSinceImprovement) {
    if (count > dominantEdits) {
      dominant = path;
      dominantEdits = count;
    }
  }
  if (dominant !== stuckPath && dominantEdits >= CROSS_FILE_TUNNEL_MIN_EDITS) {
    // Concentration is on a different file than the consecutive streak —
    // require the consecutive streak path to still dominate (≥3 of its own).
    if (
      (state.editsSinceImprovement.get(stuckPath) ?? 0) <
      CROSS_FILE_TUNNEL_MIN_EDITS
    ) {
      return null;
    }
  }

  const siblings = listSiblingSourceFiles({
    workspaceRoot: input.workspaceRoot,
    filePath: stuckPath,
  });

  const message = formatCrossFileTunnelPivotHint({
    stuckPath,
    consecutiveEdits: state.consecutiveEditsOnTunnel,
    siblings,
    failingOutput: state.lastFailingOutput,
  });

  state.pivotsInjected += 1;
  state.stuckOnSingleFile = true;
  // Require a fresh streak before re-firing (cap still applies).
  state.consecutiveEditsOnTunnel = 0;
  state.unimprovedVerificationRuns = 0;

  return {
    message,
    stuckPath,
    siblings,
    consecutiveEdits: dominantEdits,
  };
}

/**
 * Compact enrichment payload for clean-context critic / rollback diagnosis
 * when stuck on a single file during oscillation / dead-end rollback.
 */
export function buildCrossFileCriticEnrichment(input: {
  state: CrossFileTunnelPivotState;
  workspaceRoot: string;
}): {
  stuckPath: string | null;
  siblings: string[];
  assertionDiff: string;
  enrichmentText: string;
} | null {
  const { state } = input;
  const stuckPath = state.tunnelPath;
  if (!stuckPath) return null;

  const editsOnStuck = state.editsSinceImprovement.get(stuckPath) ?? 0;
  const eligible =
    state.stuckOnSingleFile ||
    (state.consecutiveEditsOnTunnel >= CROSS_FILE_TUNNEL_MIN_EDITS &&
      state.unimprovedVerificationRuns >=
        CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS) ||
    editsOnStuck >= CROSS_FILE_TUNNEL_MIN_EDITS;
  if (!eligible) return null;

  const siblings = listSiblingSourceFiles({
    workspaceRoot: input.workspaceRoot,
    filePath: stuckPath,
  });
  const assertion = extractAssertionDiff(state.lastFailingOutput);
  const assertionDiff =
    assertion.expected !== null || assertion.received !== null
      ? `expected=${JSON.stringify(assertion.expected ?? "?")} received=${JSON.stringify(assertion.received ?? "?")}`
      : clip(assertion.summary, 200);

  const siblingList =
    siblings.length > 0
      ? siblings.slice(0, 8).join(", ")
      : "(none in same directory)";

  const enrichmentText = [
    `Cross-file tunnel: stuck rewriting \`${stuckPath}\` while verification stays red.`,
    `Assertion mismatch: ${assertionDiff}.`,
    `Sibling contract/caller files to inspect: ${siblingList}.`,
    "Diagnose the shared invariant across these files — do not keep micro-editing the stuck file alone.",
  ].join(" ");

  return {
    stuckPath,
    siblings,
    assertionDiff,
    enrichmentText,
  };
}

export function crossFileTunnelPivotEvent(input: {
  turn: number;
  timestamp: string;
  stuckPath: string;
  pivotIndex: number;
  siblings: readonly string[];
}): {
  kind: "cross_file_tunnel_pivot";
  turn: number;
  timestamp: string;
  stuckPath: string;
  pivotIndex: number;
  siblings: string[];
} {
  return {
    kind: "cross_file_tunnel_pivot",
    turn: input.turn,
    timestamp: input.timestamp,
    stuckPath: input.stuckPath,
    pivotIndex: input.pivotIndex,
    siblings: [...input.siblings],
  };
}
