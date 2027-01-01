/**
 * Agent-tools read / glob / grep primitives with X12-A file-safety wiring.
 *
 * Opt out of ignore matching only for explicit test fixtures via
 * `{ respectIgnore: false }` or a disabled matcher.
 */

import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { resolveContainedPath } from "../../utils/path-containment.js";
import {
  AtomicFileWriter,
  FileFidelity,
  LockfileGuard,
  WorkspaceIgnoreMatcher,
  inspectTextFile,
  type AtomicWriteOptions,
  type AtomicWriteResult,
  type FileFidelityReadOptions,
  type LockfileGuardOptions,
  type WorkspaceIgnoreMatcherOptions,
} from "./file-safety/index.js";

export interface AgentToolsSafetyOptions {
  /**
   * When false, skip `.gitignore` / `.projectosignore` / default exclusions.
   * Intended for explicit test fixtures only.
   */
  respectIgnore?: boolean;
  /** Override matcher (e.g. `WorkspaceIgnoreMatcher.disabled()`). */
  ignoreMatcher?: WorkspaceIgnoreMatcher;
  /** Forwarded to WorkspaceIgnoreMatcher.fromWorkspaceRoot. */
  ignoreOptions?: WorkspaceIgnoreMatcherOptions;
  /** FileFidelity read options (maxBytes, allowBinary). */
  readOptions?: FileFidelityReadOptions;
  /** LockfileGuard override for write/edit helpers. */
  lockfile?: LockfileGuardOptions;
}

const SKIP_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  ".projectos",
  ".codegraph",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
]);

function resolveIgnoreMatcher(
  workspaceRoot: string,
  options: AgentToolsSafetyOptions = {},
): WorkspaceIgnoreMatcher {
  if (options.respectIgnore === false) {
    return WorkspaceIgnoreMatcher.disabled();
  }
  if (options.ignoreMatcher) return options.ignoreMatcher;
  return WorkspaceIgnoreMatcher.fromWorkspaceRoot(
    workspaceRoot,
    options.ignoreOptions ?? {},
  );
}

export function readWorkspaceTextFile(
  workspaceRoot: string,
  relativePath: string,
  options: AgentToolsSafetyOptions = {},
): { ok: true; text: string; path: string } | { ok: false; error: string } {
  const trimmed = relativePath.trim();
  if (!trimmed) {
    return { ok: false, error: "readFile requires path" };
  }

  let absolute: string;
  try {
    absolute = resolveContainedPath(workspaceRoot, trimmed);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const matcher = resolveIgnoreMatcher(workspaceRoot, options);
  if (matcher.isIgnored(trimmed, { isDirectory: false })) {
    return {
      ok: false,
      error: `Path is ignored by workspace ignore rules: ${trimmed}`,
    };
  }

  const inspected = inspectTextFile(absolute, options.readOptions ?? {});
  if (!inspected.ok) {
    return { ok: false, error: inspected.message };
  }
  return { ok: true, text: inspected.text, path: trimmed };
}

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/gu, "/");
  let regex = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (ch === "*" && normalized[i + 1] === "*") {
      regex += ".*";
      i += 1;
      if (normalized[i + 1] === "/") i += 1;
      continue;
    }
    if (ch === "*") {
      regex += "[^/]*";
      continue;
    }
    if (ch === "?") {
      regex += "[^/]";
      continue;
    }
    if ("+.^$()[]{}|".includes(ch)) {
      regex += `\\${ch}`;
      continue;
    }
    regex += ch;
  }
  regex += "$";
  return new RegExp(regex, "u");
}

function walkFiles(input: {
  workspaceRoot: string;
  relativeDir?: string;
  maxEntries?: number;
  matcher: WorkspaceIgnoreMatcher;
}): string[] {
  const root = realpathSync(input.workspaceRoot);
  const startRel = input.relativeDir?.replace(/\\/gu, "/").replace(/^\.\//u, "") ?? "";
  const startAbs = startRel ? resolve(root, startRel) : root;
  if (!startAbs.startsWith(root) && startAbs !== root) return [];
  const maxEntries = input.maxEntries ?? 2_000;
  const out: string[] = [];

  const visit = (absDir: string, relDir: string): void => {
    if (out.length >= maxEntries) return;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= maxEntries) return;
      if (entry.name === "." || entry.name === "..") continue;
      if (SKIP_DIR_NAMES.has(entry.name) || entry.name.startsWith(".codegraph")) {
        continue;
      }
      const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const childAbs = join(absDir, entry.name);
      let stats;
      try {
        stats = lstatSync(childAbs);
      } catch {
        continue;
      }
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) {
        if (input.matcher.isIgnored(childRel, { isDirectory: true })) continue;
        visit(childAbs, childRel);
        continue;
      }
      if (stats.isFile()) {
        if (input.matcher.isIgnored(childRel, { isDirectory: false })) continue;
        out.push(childRel);
      }
    }
  };

  if (!existsSync(startAbs)) return [];
  const startStats = lstatSync(startAbs);
  if (startStats.isFile()) {
    if (
      startRel &&
      !input.matcher.isIgnored(startRel, { isDirectory: false })
    ) {
      return [startRel];
    }
    return [];
  }
  if (!startStats.isDirectory() || startStats.isSymbolicLink()) return [];
  visit(startAbs, startRel);
  return out;
}

export function globWorkspaceFiles(
  workspaceRoot: string,
  pattern: string,
  options: AgentToolsSafetyOptions & {
    path?: string;
    maxEntries?: number;
  } = {},
): { ok: true; matches: string[] } | { ok: false; error: string } {
  const trimmed = pattern.trim();
  if (
    !trimmed ||
    trimmed.includes("\0") ||
    trimmed.split(/[\\/]/u).includes("..")
  ) {
    return {
      ok: false,
      error: "pattern must be a workspace-relative glob without '..'",
    };
  }

  const matcher = resolveIgnoreMatcher(workspaceRoot, options);
  const files = walkFiles({
    workspaceRoot,
    ...(options.path ? { relativeDir: options.path } : {}),
    maxEntries: 20_000,
    matcher,
  });
  const re = globToRegExp(trimmed);
  const maxEntries = options.maxEntries ?? 500;
  const matches = files.filter((file) => re.test(file)).slice(0, maxEntries);
  return { ok: true, matches };
}

export function grepWorkspaceFiles(
  workspaceRoot: string,
  query: string,
  options: AgentToolsSafetyOptions & {
    path?: string;
    maxMatches?: number;
    caseInsensitive?: boolean;
  } = {},
):
  | { ok: true; hits: Array<{ path: string; line: number; text: string }> }
  | { ok: false; error: string } {
  if (!query) {
    return { ok: false, error: "grep requires a non-empty query" };
  }

  const matcher = resolveIgnoreMatcher(workspaceRoot, options);
  const fidelity = new FileFidelity(options.readOptions);
  const files = walkFiles({
    workspaceRoot,
    ...(options.path ? { relativeDir: options.path } : {}),
    maxEntries: 5_000,
    matcher,
  });

  const flags = options.caseInsensitive ? "iu" : "u";
  let regex: RegExp;
  try {
    regex = new RegExp(query, flags);
  } catch {
    // Literal fallback when query is not a valid RegExp.
    regex = new RegExp(
      query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
      flags,
    );
  }

  const maxMatches = options.maxMatches ?? 200;
  const hits: Array<{ path: string; line: number; text: string }> = [];
  const root = realpathSync(workspaceRoot);

  for (const file of files) {
    if (hits.length >= maxMatches) break;
    const absolute = resolve(root, file);
    if (!absolute.startsWith(root + sep) && absolute !== root) continue;
    const inspected = fidelity.read(absolute);
    if (!inspected.ok) continue;
    const lines = inspected.text.split(/\r?\n/u);
    for (let i = 0; i < lines.length; i += 1) {
      if (hits.length >= maxMatches) break;
      const line = lines[i] ?? "";
      if (regex.test(line)) {
        hits.push({ path: file, line: i + 1, text: line });
      }
    }
  }

  return { ok: true, hits };
}

/**
 * Legacy-compatible string read used by `runAgentTool("readFile")`.
 * Respects ignore + fidelity unless opted out.
 */
export function readWorkspaceFileOutput(
  workspaceRoot: string,
  relativePath: string,
  options: AgentToolsSafetyOptions = {},
): string {
  const result = readWorkspaceTextFile(workspaceRoot, relativePath, options);
  if (!result.ok) return result.error;
  return result.text;
}

/** Escape hatch used only by tests that need the raw utf8 read path. */
export function readWorkspaceFileRaw(
  workspaceRoot: string,
  relativePath: string,
): string {
  const absolute = resolveContainedPath(workspaceRoot, relativePath);
  return readFileSync(absolute, "utf8");
}

/**
 * Guard used by edit_file / write_file style mutations: lockfile + generated
 * artifacts are blocked unless `allowLockfileMutation` is set.
 */
export function assertEditableWorkspacePath(
  relativePath: string,
  options: LockfileGuardOptions = {},
): { ok: true } | { ok: false; error: string } {
  const result = new LockfileGuard().check(relativePath, options);
  if (!result.allowed) {
    return { ok: false, error: result.message ?? "lockfile mutation blocked" };
  }
  return { ok: true };
}

/**
 * Atomic create/overwrite with symlink escape guard, lockfile guard, and
 * FileFidelity preservation (BOM / EOL / +x).
 */
export function writeWorkspaceTextFile(
  workspaceRoot: string,
  relativePath: string,
  contents: string,
  options: AgentToolsSafetyOptions & AtomicWriteOptions = {},
): { ok: true; result: AtomicWriteResult } | { ok: false; error: string } {
  const gate = assertEditableWorkspacePath(relativePath, options.lockfile ?? {});
  if (!gate.ok) return gate;
  try {
    const writer = new AtomicFileWriter(workspaceRoot);
    const result = writer.write(relativePath, contents, options);
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function toWorkspaceRelativeSafe(
  workspaceRoot: string,
  absolutePath: string,
): string {
  const root = realpathSync(workspaceRoot);
  const abs = resolve(absolutePath);
  const rel = relative(root, abs).replace(/\\/gu, "/");
  if (!rel || rel.startsWith("..") || rel.includes("\0")) {
    throw new Error("Resolved path escapes workspace root");
  }
  return rel;
}
