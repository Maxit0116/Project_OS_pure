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

const PROTECTED_LINE_RE =
  /(?:protected\s+files?|do\s+not\s+(?:modify|edit|change|touch)|don't\s+(?:modify|edit|change|touch)|must\s+not\s+(?:modify|edit|change|touch)|never\s+(?:modify|edit|change|touch))\s*[:=]?\s*([^\n]+)/gi;

const PATH_TOKEN_RE =
  /[`"']?((?:[\w.-]+\/)*[\w.-]+\.[A-Za-z0-9]+)[`"']?/g;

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

function collectPathTokens(fragment: string): string[] {
  const out: string[] = [];
  const text = fragment.trim();
  if (!text) return out;
  PATH_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PATH_TOKEN_RE.exec(text)) !== null) {
    const norm = normalizeProtectedPath(match[1] ?? "");
    if (norm) out.push(norm);
  }
  // Bare filename without extension separator already captured; also accept
  // comma/space-separated tokens that look like paths.
  if (out.length === 0) {
    for (const part of text.split(/[,;\s]+/)) {
      const norm = normalizeProtectedPath(part);
      if (norm && /[./]/.test(norm)) out.push(norm);
    }
  }
  return out;
}

/**
 * Extract protected / do-not-modify file patterns from a task prompt.
 */
export function extractProtectedPathsFromPrompt(prompt: string): string[] {
  if (!prompt?.trim()) return [];
  const found = new Set<string>();
  PROTECTED_LINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PROTECTED_LINE_RE.exec(prompt)) !== null) {
    for (const path of collectPathTokens(match[1] ?? "")) {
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
