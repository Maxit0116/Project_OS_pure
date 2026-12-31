/**
 * X4-A — Protected-file guard for edit_file / write_file.
 *
 * Extracts explicit "do not modify …" / "protected files: …" paths from the
 * task prompt (plus optional loop-option overrides) and refuses mutations so
 * a passing solution is never invalidated by an accidental package.json edit.
 */

import { normalizeWorkspaceRelative } from "./path-safety.js";

/** Marker the model sees when a write is refused. */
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
