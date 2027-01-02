/**
 * X4-A / X5-A — Protected-file guard for edit_file / write_file / bash.
 *
 * Extracts explicit "do not modify …" / "protected files: …" paths from the
 * task prompt (plus optional loop-option overrides) and refuses mutations so
 * a passing solution is never invalidated by an accidental package.json edit.
 *
 * X5-A: when `bash` mutates a protected path, automatically restore via
 * `git checkout -- <path>` (or unlink if untracked) and append a clear
 * `[PROTECTED_FILE] Reverted…` notice.
 */

import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { normalizeWorkspaceRelative } from "./path-safety.js";

/** Marker the model sees when a write is refused / bash mutation reverted. */
export const PROTECTED_FILE_MARKER = "[PROTECTED_FILE]";

const PROTECTED_CUE_RE =
  /(?:protected\s+files?\s*[:=]?|\b(?:do\s+not|don't|must\s+not|never)\s+(?:modify|edit|change|touch)\b)/gi;

const PATH_AT_START_RE =
  /^[`"']?((?:[\w.-]+\/)*[\w.-]+\.[A-Za-z0-9]+)[`"']?/;

const LIST_SEP_RE = /^(?:\s*[,;]\s*|\s+and\s+|\s+)/i;

/**
 * Normalize a candidate path for set membership (strip ./, unify separators).
 */
export function normalizeProtectedPath(raw: string): string {
  const trimmed = raw.trim().replace(/^['"`]+|['"`]+$/g, "");
  if (!trimmed) return "";
  try {
    return normalizeWorkspaceRelative(trimmed).replace(/\\/g, "/");
  } catch {
    return trimmed.replace(/\\/g, "/").replace(/^\.\//, "");
  }
}

/**
 * Consume a consecutive path list immediately after a protective cue.
 * Stops at the first non-path token so "do not modify it) and write
 * output.json" does not treat `output.json` as protected.
 */
function collectImmediatePathList(fragment: string): string[] {
  const out: string[] = [];
  let rest = fragment.trim();
  while (rest) {
    const match = PATH_AT_START_RE.exec(rest);
    if (!match?.[1]) break;
    const norm = normalizeProtectedPath(match[1]);
    if (norm) out.push(norm);
    rest = rest.slice(match[0].length);
    const sep = LIST_SEP_RE.exec(rest);
    if (!sep) break;
    rest = rest.slice(sep[0].length);
  }
  return out;
}

/**
 * Extract protected / do-not-modify file patterns from a task prompt.
 * Only paths that appear immediately after the cue (or as a comma list
 * after `protected files:`) are collected.
 */
export function extractProtectedPathsFromPrompt(prompt: string): string[] {
  if (!prompt?.trim()) return [];
  const found = new Set<string>();
  PROTECTED_CUE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PROTECTED_CUE_RE.exec(prompt)) !== null) {
    const after = prompt.slice(match.index + match[0].length);
    for (const path of collectImmediatePathList(after)) {
      found.add(path);
    }
  }
  return [...found].sort();
}

/**
 * Merge prompt-extracted paths with optional explicit config overrides.
 */
export function resolveProtectedPaths(input: {
  userPrompt?: string;
  protectedPaths?: readonly string[];
}): string[] {
  const found = new Set<string>();
  for (const path of extractProtectedPathsFromPrompt(input.userPrompt ?? "")) {
    found.add(path);
  }
  for (const raw of input.protectedPaths ?? []) {
    const norm = normalizeProtectedPath(raw);
    if (norm) found.add(norm);
  }
  return [...found].sort();
}

/**
 * True when `relativePath` matches a protected path (exact or basename for
 * root-level files like `package.json`).
 */
export function isProtectedPath(
  relativePath: string,
  protectedPaths: readonly string[],
): boolean {
  if (protectedPaths.length === 0) return false;
  const target = normalizeProtectedPath(relativePath);
  if (!target) return false;
  const targetBase = target.includes("/")
    ? target.slice(target.lastIndexOf("/") + 1)
    : target;
  for (const protectedPath of protectedPaths) {
    if (protectedPath === target) return true;
    // Root-level protected filenames match anywhere that basename lands
    // only when the protected entry itself is basename-only.
    if (!protectedPath.includes("/") && protectedPath === targetBase) {
      return true;
    }
  }
  return false;
}

export function formatProtectedFileError(relativePath: string): string {
  const path = normalizeProtectedPath(relativePath) || relativePath;
  return (
    `${PROTECTED_FILE_MARKER} Refused to modify protected path \`${path}\`. ` +
    `The task forbids changing this file — leave it untouched and edit only ` +
    `the intended source files.`
  );
}

/**
 * X5-A notice appended to bash tool output after an unauthorized mutation is
 * rolled back.
 */
export function formatProtectedFileBashRevertNotice(relativePath: string): string {
  const path = normalizeProtectedPath(relativePath) || relativePath;
  return (
    `${PROTECTED_FILE_MARKER} Reverted unauthorized modification to ${path}; ` +
    `do not modify protected config/test files.`
  );
}

function runGit(
  cwd: string,
  args: string[],
): { ok: boolean; stdout: string } {
  try {
    const result = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      ok: result.status === 0 && !result.error,
      stdout: String(result.stdout ?? "").replace(/\n$/, ""),
    };
  } catch {
    return { ok: false, stdout: "" };
  }
}

function isTrackedPath(workspaceRoot: string, relativePath: string): boolean {
  const result = runGit(workspaceRoot, [
    "ls-files",
    "--error-unmatch",
    "--",
    relativePath,
  ]);
  return result.ok;
}

/**
 * Restore a single protected path after an unauthorized bash mutation.
 * Tracked → `git checkout -- <path>`; untracked → unlink.
 */
export function restoreProtectedPath(
  workspaceRoot: string,
  relativePath: string,
): boolean {
  const root = resolve(workspaceRoot);
  const rel = normalizeProtectedPath(relativePath);
  if (!rel) return false;
  const abs = join(root, rel);
  try {
    if (isTrackedPath(root, rel)) {
      const checked = runGit(root, ["checkout", "--", rel]);
      return checked.ok;
    }
    if (existsSync(abs)) {
      rmSync(abs, { recursive: true, force: true });
      return true;
    }
    // Already absent — treat as restored.
    return true;
  } catch {
    return false;
  }
}

export interface RevertProtectedBashMutationsResult {
  reverted: string[];
  notices: string[];
  /** Mutated files with protected paths removed. */
  remainingMutatedFiles: string[];
}

/**
 * X5-A: if bash dirtied any protected path, restore each and emit notices.
 */
export function revertProtectedBashMutations(input: {
  workspaceRoot: string;
  mutatedFiles: readonly string[];
  protectedPaths: readonly string[];
}): RevertProtectedBashMutationsResult {
  if (
    input.protectedPaths.length === 0 ||
    input.mutatedFiles.length === 0
  ) {
    return {
      reverted: [],
      notices: [],
      remainingMutatedFiles: [...input.mutatedFiles],
    };
  }

  const reverted: string[] = [];
  const notices: string[] = [];
  const remaining: string[] = [];

  for (const raw of input.mutatedFiles) {
    if (isProtectedPath(raw, input.protectedPaths)) {
      const rel = normalizeProtectedPath(raw) || raw;
      if (restoreProtectedPath(input.workspaceRoot, rel)) {
        reverted.push(rel);
        notices.push(formatProtectedFileBashRevertNotice(rel));
        continue;
      }
    }
    remaining.push(raw);
  }

  return {
    reverted,
    notices,
    remainingMutatedFiles: remaining,
  };
}
