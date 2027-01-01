/**
 * X12-A — Unified workspace ignore matcher.
 *
 * Parses `.projectosignore` and `.gitignore` (comments, negation `!`, globs,
 * directory trailing `/`) and layers default secret/noise exclusions.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Built-in secret / noise exclusions always applied unless explicitly disabled. */
export const DEFAULT_IGNORE_PATTERNS: readonly string[] = Object.freeze([
  ".env",
  ".env.*",
  "*.pem",
  "*.key",
  "id_rsa*",
  ".git/",
]);

export interface IgnoreRule {
  /** Raw pattern text without leading `!`. */
  pattern: string;
  /** When true, a match un-ignores the path. */
  negated: boolean;
  /** When true, only directories match. */
  directoryOnly: boolean;
  /** Anchored to workspace root (leading `/` in the source pattern). */
  rooted: boolean;
  /** Compiled matcher. */
  match: (relativePath: string, isDirectory: boolean) => boolean;
}

export interface WorkspaceIgnoreMatcherOptions {
  /** Extra patterns in gitignore syntax (applied after file-sourced rules). */
  extraPatterns?: readonly string[];
  /** When false, skip DEFAULT_IGNORE_PATTERNS. Default true. */
  includeDefaults?: boolean;
  /**
   * Clean opt-out for explicit test fixtures / callers that must see ignored
   * paths. When true, `isIgnored` always returns false.
   */
  disabled?: boolean;
}

export class WorkspaceIgnoreMatcher {
  private readonly rules: IgnoreRule[];
  private readonly disabled: boolean;

  constructor(patterns: readonly string[], options: WorkspaceIgnoreMatcherOptions = {}) {
    this.disabled = options.disabled === true;
    const collected: string[] = [];
    if (options.includeDefaults !== false) {
      collected.push(...DEFAULT_IGNORE_PATTERNS);
    }
    collected.push(...patterns);
    if (options.extraPatterns) {
      collected.push(...options.extraPatterns);
    }
    this.rules = parseIgnorePatterns(collected);
  }

  /** Load `.gitignore` + `.projectosignore` from a workspace root. */
  static fromWorkspaceRoot(
    workspaceRoot: string,
    options: WorkspaceIgnoreMatcherOptions = {},
  ): WorkspaceIgnoreMatcher {
    const patterns: string[] = [];
    for (const name of [".gitignore", ".projectosignore"] as const) {
      const absolute = join(workspaceRoot, name);
      if (!existsSync(absolute)) continue;
      try {
        patterns.push(readFileSync(absolute, "utf8"));
      } catch {
        // Unreadable ignore file — skip; defaults still apply.
      }
    }
    return new WorkspaceIgnoreMatcher(patterns, options);
  }

  /** Parse a single ignore-file body (may contain newlines). */
  static fromPatterns(
    patterns: readonly string[],
    options: WorkspaceIgnoreMatcherOptions = {},
  ): WorkspaceIgnoreMatcher {
    return new WorkspaceIgnoreMatcher(patterns, options);
  }

  /** Opt-out matcher that never ignores (for explicit test fixtures). */
  static disabled(): WorkspaceIgnoreMatcher {
    return new WorkspaceIgnoreMatcher([], {
      includeDefaults: false,
      disabled: true,
    });
  }

  isIgnored(
    relativePath: string,
    options: { isDirectory?: boolean } = {},
  ): boolean {
    if (this.disabled) return false;
    const normalized = normalizeRelativePath(relativePath);
    if (!normalized) return false;

    let isDirectory = options.isDirectory;
    if (isDirectory === undefined && normalized.endsWith("/")) {
      isDirectory = true;
    }
    const pathForMatch = normalized.replace(/\/+$/u, "");
    if (!pathForMatch) {
      // Root itself is never ignored.
      return false;
    }

    let ignored = false;
    for (const rule of this.rules) {
      if (rule.match(pathForMatch, isDirectory === true)) {
        ignored = !rule.negated;
      }
    }
    return ignored;
  }

  /** Filter a list of relative paths, dropping ignored entries. */
  filter(
    relativePaths: readonly string[],
    options: { isDirectory?: (path: string) => boolean } = {},
  ): string[] {
    return relativePaths.filter((path) => {
      const dirHint = options.isDirectory?.(path);
      return !this.isIgnored(path, {
        ...(dirHint !== undefined ? { isDirectory: dirHint } : {}),
      });
    });
  }

  /**
   * Convenience: if the path exists on disk under `workspaceRoot`, infer
   * directory-ness via `statSync`; otherwise treat as a file path.
   */
  isIgnoredInWorkspace(workspaceRoot: string, relativePath: string): boolean {
    const normalized = normalizeRelativePath(relativePath);
    if (!normalized) return false;
    const absolute = join(workspaceRoot, normalized);
    let isDirectory: boolean | undefined;
    try {
      if (existsSync(absolute)) {
        isDirectory = statSync(absolute).isDirectory();
      }
    } catch {
      isDirectory = undefined;
    }
    return this.isIgnored(normalized, {
      ...(isDirectory !== undefined ? { isDirectory } : {}),
    });
  }
}

export function parseIgnorePatterns(chunks: readonly string[]): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const chunk of chunks) {
    for (const rawLine of chunk.split(/\r?\n/u)) {
      const rule = parseIgnoreLine(rawLine);
      if (rule) rules.push(rule);
    }
  }
  return rules;
}

export function parseIgnoreLine(rawLine: string): IgnoreRule | null {
  let line = rawLine.replace(/\s+$/u, "");
  if (!line || line.startsWith("#")) return null;
  // Unescape leading `\#` / `\!` per gitignore.
  if (line.startsWith("\\#") || line.startsWith("\\!")) {
    line = line.slice(1);
  }

  let negated = false;
  if (line.startsWith("!")) {
    negated = true;
    line = line.slice(1);
  }
  if (!line) return null;

  let directoryOnly = false;
  if (line.endsWith("/")) {
    directoryOnly = true;
    line = line.slice(0, -1);
  }
  if (!line) return null;

  let rooted = false;
  if (line.startsWith("/")) {
    rooted = true;
    line = line.slice(1);
  }

  const pattern = line;
  const regex = globToIgnoreRegExp(pattern, rooted);

  return {
    pattern,
    negated,
    directoryOnly,
    rooted,
    match(relativePath: string, isDirectory: boolean): boolean {
      if (directoryOnly && !isDirectory) {
        // Also match when any path segment is the ignored directory name for
        // patterns like `build/` — git treats dir rules as matching the dir
        // and everything under it when walking; for path queries we match if
        // the path is the dir or lives under it.
        if (!pathIsOrUnderDirectoryMatch(relativePath, regex, pattern, rooted)) {
          return false;
        }
        return true;
      }
      if (directoryOnly) {
        return (
          regex.test(relativePath) ||
          pathIsOrUnderDirectoryMatch(relativePath, regex, pattern, rooted)
        );
      }
      return matchFilePath(relativePath, regex, pattern, rooted);
    },
  };
}

function pathIsOrUnderDirectoryMatch(
  relativePath: string,
  regex: RegExp,
  pattern: string,
  rooted: boolean,
): boolean {
  if (regex.test(relativePath)) return true;
  // Any ancestor directory matching the pattern should ignore descendants.
  const parts = relativePath.split("/");
  for (let i = 1; i < parts.length; i += 1) {
    const ancestor = parts.slice(0, i).join("/");
    if (matchFilePath(ancestor, regex, pattern, rooted)) return true;
  }
  return false;
}

function matchFilePath(
  relativePath: string,
  regex: RegExp,
  pattern: string,
  rooted: boolean,
): boolean {
  if (rooted || pattern.includes("/")) {
    return regex.test(relativePath);
  }
  // Basename-only patterns match in any directory.
  if (regex.test(relativePath)) return true;
  const base = relativePath.includes("/")
    ? relativePath.slice(relativePath.lastIndexOf("/") + 1)
    : relativePath;
  return regex.test(base);
}

/**
 * Convert a single gitignore glob into a RegExp that matches a normalized
 * relative path (no leading `./`, forward slashes).
 */
export function globToIgnoreRegExp(pattern: string, rooted: boolean): RegExp {
  const normalized = pattern.replace(/\\/gu, "/");
  let source = "^";
  // Unrooted patterns without `/` are matched against basename separately;
  // here we still compile a full-path form for rooted / slash-containing globs.
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (ch === "*" && normalized[i + 1] === "*") {
      // `/**/` or `**` — match across directories.
      if (normalized[i + 2] === "/") {
        source += "(?:.*/)?";
        i += 2;
      } else {
        source += ".*";
        i += 1;
      }
      continue;
    }
    if (ch === "*") {
      source += "[^/]*";
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
      continue;
    }
    if (ch === "[" ) {
      // Character class — copy through to closing `]`.
      let j = i + 1;
      let classBody = "[";
      if (normalized[j] === "!") {
        classBody += "^";
        j += 1;
      } else if (normalized[j] === "^") {
        classBody += "\\^";
        j += 1;
      }
      while (j < normalized.length && normalized[j] !== "]") {
        const c = normalized[j]!;
        classBody += c === "\\" ? "\\\\" : c;
        j += 1;
      }
      classBody += "]";
      source += classBody;
      i = j;
      continue;
    }
    if ("+.^$(){}|".includes(ch)) {
      source += `\\${ch}`;
      continue;
    }
    source += ch;
  }
  source += "$";
  void rooted; // Anchoring is handled by callers via path vs basename tests.
  return new RegExp(source, "u");
}

export function normalizeRelativePath(path: string): string {
  return path
    .replace(/\\/gu, "/")
    .replace(/^\.\//u, "")
    .replace(/\/{2,}/gu, "/");
}
