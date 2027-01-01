/**
 * X6-A — Edit-oscillation (A→B→A hash cycle) & single-file tunnel-vision breaker.
 *
 * Tracks per-file SHA-256 content hashes after each successful edit_file /
 * write_file. Returning to a previously seen hash (A→B→A) triggers a sharp
 * `[OSCILLATION_DETECTED]` directive. Four-plus consecutive edits that only
 * touch one file while tests stay red and a prompt-named required sibling
 * remains untouched in `git diff` trigger a tunnel-vision reminder.
 */

import { spawnSync } from "node:child_process";

import { extractPromptNamedRequiredPaths } from "./completion-and-checkpoint-guard.js";

export const OSCILLATION_DETECTED_MARKER = "[OSCILLATION_DETECTED]";
export const TUNNEL_VISION_MARKER = "[TUNNEL_VISION]";
/** Consecutive single-file edits before tunnel-vision fires. */
export const TUNNEL_VISION_MIN_CONSECUTIVE_EDITS = 4;

export interface EditOscillationFileState {
  /** Ordered content hashes observed for this path (initial + after edits). */
  hashes: string[];
  /** Hashes observed while tests were still failing (or unknown). */
  failingHashes: Set<string>;
}

export interface EditOscillationState {
  files: Map<string, EditOscillationFileState>;
  /** Consecutive successful edit observations that touched only one unique path. */
  consecutiveSingleFileEdits: number;
  /** Path of the current single-file tunnel (null when multi-file / reset). */
  tunnelPath: string | null;
  oscillationBlocks: number;
  tunnelVisionNudges: number;
  /** Last verification bash left the suite red. */
  testsFailing: boolean;
}

export interface EditOscillationObserveInput {
  path: string;
  /** Content hash before the edit (seeded on first touch). */
  beforeSha256?: string;
  /** Content hash after a successful edit. */
  afterSha256?: string;
}

export interface EditOscillationDirective {
  kind: "oscillation" | "tunnel_vision";
  message: string;
  path: string;
  untouchedRequiredPaths: string[];
  symbolGraphSiblings?: string[];
}

function normalizeRelPath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\.\//u, "");
}

function normalizeHash(hash: string | undefined): string | null {
  if (!hash) return null;
  const trimmed = hash.trim();
  if (!trimmed) return null;
  // Accept both raw hex and `sha256:<hex>` forms from fileDiff records.
  const bare = trimmed.replace(/^sha256:/iu, "").toLowerCase();
  return bare.length > 0 ? bare : null;
}

export function createEditOscillationState(): EditOscillationState {
  return {
    files: new Map(),
    consecutiveSingleFileEdits: 0,
    tunnelPath: null,
    oscillationBlocks: 0,
    tunnelVisionNudges: 0,
    testsFailing: false,
  };
}

export function observeEditOscillationTests(input: {
  state: EditOscillationState;
  ok: boolean;
}): void {
  input.state.testsFailing = !input.ok;
  if (input.ok) {
    input.state.consecutiveSingleFileEdits = 0;
    input.state.tunnelPath = null;
  }
}

function ensureFileState(
  state: EditOscillationState,
  path: string,
): EditOscillationFileState {
  let entry = state.files.get(path);
  if (!entry) {
    entry = { hashes: [], failingHashes: new Set() };
    state.files.set(path, entry);
  }
  return entry;
}

/**
 * Seed / record hashes for one successful edit. Returns an oscillation
 * directive when afterSha revisits a previously seen (failing) hash.
 */
export function observeSuccessfulEditHash(input: {
  state: EditOscillationState;
  edit: EditOscillationObserveInput;
  userPrompt: string;
  workspaceRoot: string;
  symbolGraphSiblings?: readonly string[];
  protectedPaths?: readonly string[];
}): EditOscillationDirective | null {
  const path = normalizeRelPath(input.edit.path);
  if (!path) return null;

  const entry = ensureFileState(input.state, path);
  const before = normalizeHash(input.edit.beforeSha256);
  const after = normalizeHash(input.edit.afterSha256);

  if (before && entry.hashes.length === 0) {
    entry.hashes.push(before);
    if (input.state.testsFailing) entry.failingHashes.add(before);
  } else if (before && !entry.hashes.includes(before)) {
    // Rare: first observation already had history missing the before hash.
    entry.hashes.unshift(before);
  }

  if (!after) {
    updateTunnelStreak(input.state, path);
    return null;
  }

  const seenBefore = entry.hashes.includes(after);
  const immediatePrev = entry.hashes[entry.hashes.length - 1] ?? null;
  const isOscillation =
    seenBefore && immediatePrev !== null && immediatePrev !== after;

  entry.hashes.push(after);
  if (input.state.testsFailing || isOscillation) {
    entry.failingHashes.add(after);
  }
  // Cap history so long runs stay bounded.
  if (entry.hashes.length > 32) {
    entry.hashes.splice(0, entry.hashes.length - 32);
  }

  updateTunnelStreak(input.state, path);

  if (isOscillation) {
    input.state.oscillationBlocks += 1;
    const untouched = listUntouchedRequiredPaths({
      userPrompt: input.userPrompt,
      workspaceRoot: input.workspaceRoot,
      ...(input.protectedPaths ? { protectedPaths: input.protectedPaths } : {}),
    });
    const siblings = [
      ...untouched,
      ...(input.symbolGraphSiblings ?? []).map(normalizeRelPath),
    ].filter((p, i, arr) => p && p !== path && arr.indexOf(p) === i);

    return {
      kind: "oscillation",
      path,
      untouchedRequiredPaths: untouched,
      ...(siblings.length > 0 ? { symbolGraphSiblings: siblings } : {}),
      message: buildOscillationDirective({
        path,
        untouchedRequiredPaths: untouched,
        symbolGraphSiblings: siblings,
      }),
    };
  }

  return maybeTunnelVisionDirective(input);
}

function updateTunnelStreak(state: EditOscillationState, path: string): void {
  if (state.tunnelPath === path) {
    state.consecutiveSingleFileEdits += 1;
    return;
  }
  state.tunnelPath = path;
  state.consecutiveSingleFileEdits = 1;
}

function maybeTunnelVisionDirective(input: {
  state: EditOscillationState;
  edit: EditOscillationObserveInput;
  userPrompt: string;
  workspaceRoot: string;
  symbolGraphSiblings?: readonly string[];
  protectedPaths?: readonly string[];
}): EditOscillationDirective | null {
  const { state } = input;
  if (!state.testsFailing) return null;
  if (state.consecutiveSingleFileEdits < TUNNEL_VISION_MIN_CONSECUTIVE_EDITS) {
    return null;
  }
  const path = normalizeRelPath(input.edit.path);
  const untouched = listUntouchedRequiredPaths({
    userPrompt: input.userPrompt,
    workspaceRoot: input.workspaceRoot,
    ...(input.protectedPaths ? { protectedPaths: input.protectedPaths } : {}),
  }).filter((p) => p !== path);
  if (untouched.length === 0) return null;

  // Fire at most once per streak length milestone (4, 8, …) so we don't spam.
  if (state.consecutiveSingleFileEdits % TUNNEL_VISION_MIN_CONSECUTIVE_EDITS !== 0) {
    return null;
  }

  state.tunnelVisionNudges += 1;
  const siblings = [
    ...untouched,
    ...(input.symbolGraphSiblings ?? []).map(normalizeRelPath),
  ].filter((p, i, arr) => p && p !== path && arr.indexOf(p) === i);

  return {
    kind: "tunnel_vision",
    path,
    untouchedRequiredPaths: untouched,
    ...(siblings.length > 0 ? { symbolGraphSiblings: siblings } : {}),
    message: buildTunnelVisionDirective({
      path,
      untouchedRequiredPaths: untouched,
      consecutiveEdits: state.consecutiveSingleFileEdits,
    }),
  };
}

export function buildOscillationDirective(input: {
  path: string;
  untouchedRequiredPaths?: readonly string[];
  symbolGraphSiblings?: readonly string[];
}): string {
  const untouched = (input.untouchedRequiredPaths ?? []).filter(Boolean);
  const siblings = (input.symbolGraphSiblings ?? []).filter(
    (p) => p && p !== input.path && !untouched.includes(p),
  );
  const requiredLine =
    untouched.length > 0
      ? `Untouched required path(s) from the prompt: ${untouched
          .map((p) => `\`${p}\``)
          .join(", ")}.`
      : "No other prompt-named required paths detected.";
  const siblingLine =
    siblings.length > 0
      ? ` SymbolGraph impacted siblings/callers: ${siblings
          .map((p) => `\`${p}\``)
          .join(", ")}.`
      : "";
  return (
    `${OSCILLATION_DETECTED_MARKER} You just reverted \`${input.path}\` to an ` +
    `already-tested failing content hash (A→B→A oscillation). Do NOT flip-flop ` +
    `this file again. Change approach: inspect and edit the required sibling ` +
    `files instead of re-applying the same re-entrant hunk. ${requiredLine}` +
    siblingLine
  );
}

export function buildTunnelVisionDirective(input: {
  path: string;
  untouchedRequiredPaths: readonly string[];
  consecutiveEdits: number;
}): string {
  const listed = input.untouchedRequiredPaths
    .slice(0, 6)
    .map((p) => `\`${p}\``)
    .join(", ");
  return (
    `${TUNNEL_VISION_MARKER} ${input.consecutiveEdits}+ consecutive edits only ` +
    `touched \`${input.path}\` while tests keep failing. Untouched required ` +
    `path(s) still missing from git diff: ${listed}. Edit those paths before ` +
    `retrying the same file.`
  );
}

function runGitNameOnly(cwd: string): Set<string> {
  const dirty = new Set<string>();
  try {
    const diff = spawnSync("git", ["diff", "--name-only", "HEAD"], {
      cwd,
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
      maxBuffer: 1 * 1024 * 1024,
    });
    if (diff.status === 0 && !diff.error) {
      for (const line of String(diff.stdout ?? "").split("\n")) {
        const p = normalizeRelPath(line);
        if (p) dirty.add(p);
      }
    }
    const porcelain = spawnSync(
      "git",
      ["status", "--porcelain", "--untracked-files=normal"],
      {
        cwd,
        encoding: "utf8",
        timeout: 5_000,
        windowsHide: true,
        maxBuffer: 1 * 1024 * 1024,
      },
    );
    if (porcelain.status === 0 && !porcelain.error) {
      for (const line of String(porcelain.stdout ?? "").split("\n")) {
        if (!line.trim()) continue;
        let pathPart = line.slice(3);
        const rename = pathPart.indexOf(" -> ");
        if (rename >= 0) pathPart = pathPart.slice(rename + 4);
        const rel = normalizeRelPath(pathPart.replace(/^"|"$/g, ""));
        if (rel) dirty.add(rel);
      }
    }
  } catch {
    // best-effort
  }
  return dirty;
}

/**
 * Prompt-named required source paths that are still absent from `git diff`.
 */
export function listUntouchedRequiredPaths(input: {
  userPrompt: string;
  workspaceRoot: string;
  protectedPaths?: readonly string[];
}): string[] {
  const required = extractPromptNamedRequiredPaths(
    input.userPrompt,
    input.protectedPaths,
  );
  if (required.length === 0) return [];
  const dirty = runGitNameOnly(input.workspaceRoot);
  return required.filter((path) => !dirty.has(normalizeRelPath(path)));
}
