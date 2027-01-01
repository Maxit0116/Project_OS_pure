/**
 * X9-A — Deterministic Pre-Completion Requirement Coverage Gate.
 *
 * Before honoring a final `completed` stop (no tool calls), extract:
 * 1. Explicitly named workspace-relative file paths that exist on disk
 * 2. Explicit target symbol / API deliverables referenced with action verbs
 *    in the initial task prompt, mapped onto existing workspace files
 *
 * Compare those required existing files against files actually modified
 * (`editedFiles` ∪ `git diff --name-only`). If one or more were never
 * touched, inject a concise gap-check (capped 1–2 for the same missing set)
 * so incomplete_plan premature exits cannot slip through quietly.
 *
 * Zero overhead on clean tasks: when every required existing file was
 * already modified, the gate returns null without nudging.
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { listActualWorkspaceDiffPaths } from "./completion-and-checkpoint-guard.js";

/** Hard cap — never inflate tokens with endless coverage nudges. */
export const REQUIREMENT_COVERAGE_NUDGE_LIMIT = 2;

export const REQUIREMENT_COVERAGE_MARKER = "[REQUIREMENT_COVERAGE_GATE]";

const NOISE_DIR_RE =
  /(^|\/)(?:node_modules|dist|build|\.cache|\.vitest|coverage|\.next|\.turbo|eval-output|\.projectos|\.git)(\/|$)/i;

const SOURCE_EXT_RE =
  /\.(?:[cm]?[jt]sx?|mjs|cjs|py|go|rs|java|kt|swift)$/i;

const ACTION_VERB_RE =
  /\b(?:fix|update|modify|implement|change|edit|wire|repair|correct|rewrite|refactor|adjust|patch|touch|extend|harden|complete|finish|add|create|restore|replace|rewrite|migrate|port)\b/i;

const ROOTED_PATH_RE =
  /(?<![A-Za-z0-9_./-])((?:src|lib|app|tests?|scripts?|packages?|services?|projectos)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/g;

const BARE_PATH_RE =
  /(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]+)/g;

/**
 * Captures slash-/comma-/and-separated symbol lists that follow an action
 * verb, e.g. `Fix hash/invalidate/cache (and builder wiring)`,
 * `Fix types/contracts`, or `Fix lock and pool`.
 *
 * Separators between symbols: `/`, `,`, or the conjunction `and`.
 */
/**
 * After the conjunction `and`, refuse to continue the symbol list when the
 * next token is itself an action verb (e.g. "update src/types.ts and fix …"
 * must leave `fix …` for a subsequent match so `builder` still extracts).
 */
const ACTION_SYMBOL_LIST_RE =
  /\b(?:fix|update|modify|implement|change|edit|wire|repair|correct|rewrite|refactor|adjust|patch|touch|extend|harden|complete|finish|add|create|restore|replace|migrate|port)\b(?:\s+(?:the|a|an))?\s+([A-Za-z][A-Za-z0-9_.-]*(?:(?:\s*[/,]\s*|\s+and\s+(?!fix|update|modify|implement|change|edit|wire|repair|correct|rewrite|refactor|adjust|patch|touch|extend|harden|complete|finish|add|create|restore|replace|migrate|port)\b)[A-Za-z][A-Za-z0-9_.-]*){0,8})(?:\s*\((?:and\s+)?([A-Za-z][A-Za-z0-9_.-]*)(?:\s+(?:wiring|module|api|file|layer|path|code))?[^)]*\))?/gi;

const PAREN_WIRING_RE =
  /\((?:and\s+)?([A-Za-z][A-Za-z0-9_.-]*)\s+(?:wiring|module|api|file|layer|path)\)/gi;

const STOP_SYMBOLS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "so",
  "to",
  "for",
  "with",
  "from",
  "into",
  "that",
  "this",
  "these",
  "those",
  "all",
  "any",
  "both",
  "each",
  "code",
  "file",
  "files",
  "module",
  "modules",
  "api",
  "apis",
  "path",
  "paths",
  "layer",
  "wiring",
  "tests",
  "test",
  "typecheck",
  "build",
  "repo",
  "workspace",
  "source",
  "sources",
  "bug",
  "bugs",
  "issue",
  "issues",
  "error",
  "errors",
  "behavior",
  "behaviour",
  "grading",
  "behavioral",
  "only",
]);

export interface RequirementCoverageGateState {
  nudgesTriggered: number;
  /** Fingerprint of the last missing-set that already received a nudge. */
  lastMissingFingerprint: string | null;
  /** How many nudges fired for the current missing fingerprint. */
  nudgesForCurrentMissing: number;
}

export function createRequirementCoverageGateState(): RequirementCoverageGateState {
  return {
    nudgesTriggered: 0,
    lastMissingFingerprint: null,
    nudgesForCurrentMissing: 0,
  };
}

export interface RequirementCoverageGap {
  reason: "required_existing_files_untouched";
  message: string;
  missing: string[];
  required: string[];
  modified: string[];
}

export interface RequirementCoverageGateEvent {
  kind: "requirement_coverage_gate";
  turn: number;
  timestamp: string;
  nudgeIndex: number;
  missing: string[];
}

function normalizeRel(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//u, "").trim();
}

function isNoisePath(rel: string): boolean {
  const normalized = normalizeRel(rel);
  if (!normalized || normalized.startsWith(".git/")) return true;
  return NOISE_DIR_RE.test(normalized);
}

function pathExistsAsFile(workspaceRoot: string, rel: string): boolean {
  const abs = join(resolve(workspaceRoot), normalizeRel(rel));
  try {
    return existsSync(abs) && statSync(abs).isFile();
  } catch {
    return false;
  }
}

/**
 * Extract explicitly named workspace-relative source paths that currently
 * exist on disk (e.g. `src/builder.ts`).
 */
export function extractExistingNamedPaths(
  userPrompt: string,
  workspaceRoot: string,
): string[] {
  const found = new Set<string>();
  const add = (rel: string): void => {
    const p = normalizeRel(rel);
    if (!p || isNoisePath(p) || !SOURCE_EXT_RE.test(p)) return;
    if (pathExistsAsFile(workspaceRoot, p)) found.add(p);
  };

  let match: RegExpExecArray | null;
  const rooted = new RegExp(ROOTED_PATH_RE.source, "g");
  while ((match = rooted.exec(userPrompt)) !== null) {
    add(match[1]!);
  }
  const bare = new RegExp(BARE_PATH_RE.source, "g");
  while ((match = bare.exec(userPrompt)) !== null) {
    const rel = match[1]!;
    if (rel.includes("node_modules")) continue;
    add(rel);
  }
  return [...found].sort();
}

function stemOf(rel: string): string {
  const base = rel.includes("/") ? rel.slice(rel.lastIndexOf("/") + 1) : rel;
  return base.replace(/\.[A-Za-z0-9]+$/u, "").toLowerCase();
}

/**
 * Shallow inventory of source files under common roots, keyed by lowercase
 * basename stem (`builder` → `src/builder.ts`).
 */
export function indexWorkspaceSourceStems(
  workspaceRoot: string,
  maxFiles = 400,
): Map<string, string[]> {
  const root = resolve(workspaceRoot);
  const index = new Map<string, string[]>();
  const roots = ["src", "lib", "app", "tests", "test", "scripts", "packages", "services"];
  let count = 0;

  const add = (rel: string): void => {
    if (count >= maxFiles) return;
    const p = normalizeRel(rel);
    if (!p || isNoisePath(p) || !SOURCE_EXT_RE.test(p)) return;
    const stem = stemOf(p);
    if (!stem) return;
    const list = index.get(stem) ?? [];
    if (!list.includes(p)) {
      list.push(p);
      index.set(stem, list);
      count += 1;
    }
  };

  const walk = (dirAbs: string, dirRel: string, depth: number): void => {
    if (count >= maxFiles || depth > 6) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(dirAbs);
    } catch {
      return;
    }
    for (const name of entries) {
      if (count >= maxFiles) return;
      if (name === "." || name === ".." || name.startsWith(".")) continue;
      if (
        name === "node_modules" ||
        name === "dist" ||
        name === "build" ||
        name === ".cache" ||
        name === ".git"
      ) {
        continue;
      }
      const childAbs = join(dirAbs, name);
      const childRel = dirRel ? `${dirRel}/${name}` : name;
      if (isNoisePath(childRel)) continue;
      try {
        const st = statSync(childAbs);
        if (st.isDirectory()) {
          walk(childAbs, childRel, depth + 1);
        } else if (st.isFile()) {
          add(childRel);
        }
      } catch {
        // skip
      }
    }
  };

  for (const dir of roots) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    try {
      if (!statSync(abs).isDirectory()) continue;
    } catch {
      continue;
    }
    walk(abs, dir, 0);
  }

  // Also index top-level source files (rare but cheap).
  try {
    for (const name of readdirSync(root)) {
      if (!SOURCE_EXT_RE.test(name)) continue;
      add(name);
    }
  } catch {
    // ignore
  }

  return index;
}

function tokenizeSymbolBlob(blob: string): string[] {
  return blob
    // Split on slash, comma, whitespace, or the conjunction "and".
    .split(/(?:\s+and\s+|[\s/,]+)/iu)
    .map((s) => s.trim().replace(/^\(+|\)+$/gu, ""))
    .map((s) => s.replace(/\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs)$/iu, ""))
    .filter((s) => s.length >= 2)
    .filter((s) => !STOP_SYMBOLS.has(s.toLowerCase()))
    .filter((s) => /^[A-Za-z][A-Za-z0-9_.-]*$/u.test(s));
}

/**
 * Extract action-verb target symbols / API deliverables from the prompt
 * (e.g. `Fix hash/invalidate/cache (and builder wiring)` →
 * `hash`, `invalidate`, `cache`, `builder`;
 * `Fix types/contracts` → `types`, `contracts`;
 * `Fix lock and pool` → `lock`, `pool`).
 */
export function extractActionVerbTargetSymbols(userPrompt: string): string[] {
  if (!ACTION_VERB_RE.test(userPrompt)) return [];
  const found = new Set<string>();

  let match: RegExpExecArray | null;
  const listRe = new RegExp(ACTION_SYMBOL_LIST_RE.source, "gi");
  while ((match = listRe.exec(userPrompt)) !== null) {
    for (const token of tokenizeSymbolBlob(match[1] ?? "")) {
      found.add(token.toLowerCase());
    }
    if (match[2]) {
      for (const token of tokenizeSymbolBlob(match[2])) {
        found.add(token.toLowerCase());
      }
    }
  }

  const parenRe = new RegExp(PAREN_WIRING_RE.source, "gi");
  while ((match = parenRe.exec(userPrompt)) !== null) {
    for (const token of tokenizeSymbolBlob(match[1] ?? "")) {
      found.add(token.toLowerCase());
    }
  }

  return [...found].sort();
}

/**
 * Map action-verb symbols onto existing workspace source files by stem.
 * Ambiguous stems (multiple files) keep all candidates under common roots.
 */
export function resolveSymbolsToExistingFiles(
  symbols: readonly string[],
  workspaceRoot: string,
  stemIndex?: Map<string, string[]>,
): string[] {
  if (symbols.length === 0) return [];
  const index = stemIndex ?? indexWorkspaceSourceStems(workspaceRoot);
  const found = new Set<string>();
  for (const raw of symbols) {
    const stem = raw.toLowerCase().replace(/[^a-z0-9_.-]/gu, "");
    if (!stem || STOP_SYMBOLS.has(stem)) continue;
    const hits = index.get(stem);
    if (!hits || hits.length === 0) continue;
    for (const hit of hits) found.add(hit);
  }
  return [...found].sort();
}

/**
 * True when the prompt expresses a modification deliverable (not a pure
 * inspect/summarize ask). Named paths alone are not enough — otherwise
 * "Inspect src/a.ts and summarize" would false-positive the finish gate.
 */
export function promptHasModificationIntent(userPrompt: string): boolean {
  return ACTION_VERB_RE.test(userPrompt);
}

/**
 * Combined required existing-file set: explicit paths (only when the prompt
 * has modification intent) + action-verb symbol mappings. Only paths that
 * exist on disk are returned.
 */
export function extractRequiredExistingFiles(
  userPrompt: string,
  workspaceRoot: string,
): string[] {
  const stemIndex = indexWorkspaceSourceStems(workspaceRoot);
  const symbols = extractActionVerbTargetSymbols(userPrompt);
  const fromSymbols = resolveSymbolsToExistingFiles(
    symbols,
    workspaceRoot,
    stemIndex,
  );
  // Named paths only count when the prompt asks to change something —
  // read-only inspect/summarize prompts must stay zero-overhead.
  const named = promptHasModificationIntent(userPrompt)
    ? extractExistingNamedPaths(userPrompt, workspaceRoot)
    : [];
  return [...new Set([...named, ...fromSymbols])].sort();
}

function fingerprintMissing(missing: readonly string[]): string {
  return createHash("sha256")
    .update(missing.slice().sort().join("\0"))
    .digest("hex")
    .slice(0, 16);
}

export function formatRequirementCoverageGapMessage(
  missing: readonly string[],
): string {
  const listed = missing
    .slice(0, 8)
    .map((p) => `\`${p}\``)
    .join(", ");
  const extra = missing.length > 8 ? ` (+${missing.length - 8} more)` : "";
  return (
    `${REQUIREMENT_COVERAGE_MARKER} Required target file(s) still untouched: ` +
    `${listed}${extra}. ` +
    `Before completing, either apply the needed changes there, or explicitly ` +
    `confirm why each listed file does not require modification for this task.`
  );
}

function runGitQuiet(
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

function isInsideGitWorkTree(workspaceRoot: string): boolean {
  const result = runGitQuiet(resolve(workspaceRoot), [
    "rev-parse",
    "--is-inside-work-tree",
  ]);
  return result.ok && result.stdout.trim() === "true";
}

/**
 * X10-A — Git-diff / porcelain reconciliation for bash-written files.
 *
 * Returns workspace-relative paths that currently differ from HEAD (or are
 * newly untracked), so requirement-coverage tracking stays accurate when the
 * agent mutates files via `bash` instead of `edit_file`. Safe fallback: empty
 * list when the workspace is not a git repo (callers still keep in-memory
 * editedFiles / mutatedFiles from bash tool data).
 */
export function listBashWriteReconciledPaths(workspaceRoot: string): string[] {
  const root = resolve(workspaceRoot);
  if (!isInsideGitWorkTree(root)) {
    // Non-git fallback: reuse the shared actual-diff helper which itself
    // degrades gracefully (returns []).
    try {
      return listActualWorkspaceDiffPaths(root);
    } catch {
      return [];
    }
  }

  const names = new Set<string>();
  const add = (rel: string): void => {
    const p = normalizeRel(rel);
    if (!p || isNoisePath(p)) return;
    names.add(p);
  };

  // Prefer the shared helper (diff + cached + porcelain untracked).
  try {
    for (const p of listActualWorkspaceDiffPaths(root)) add(p);
  } catch {
    // fall through to direct porcelain
  }

  // Extra safety net: porcelain status letters for tracked dirty files.
  const porcelain = runGitQuiet(root, [
    "status",
    "--porcelain",
    "--untracked-files=normal",
  ]);
  if (porcelain.ok && porcelain.stdout) {
    for (const line of porcelain.stdout.split("\n")) {
      if (!line.trim()) continue;
      let pathPart = line.slice(3);
      const rename = pathPart.indexOf(" -> ");
      if (rename >= 0) pathPart = pathPart.slice(rename + 4);
      const rel = pathPart.replace(/^"|"$/g, "").trim();
      if (rel.endsWith("/")) continue;
      add(rel);
    }
  }

  // Also fold `git diff --name-only` (unstaged) explicitly.
  const diff = runGitQuiet(root, ["diff", "--name-only", "HEAD"]);
  if (diff.ok && diff.stdout) {
    for (const line of diff.stdout.split("\n")) {
      if (line.trim()) add(line.trim());
    }
  }

  return [...names].sort();
}

/**
 * X10-A — Merge bash/git-diff reconciled paths into an in-memory editedFiles
 * set. Returns the newly discovered paths that were not already tracked.
 */
export function reconcileEditedFilesFromGit(input: {
  workspaceRoot: string;
  editedFiles: Set<string>;
  /** Optional extra paths (e.g. bash `mutatedFiles` payload). */
  extraPaths?: readonly string[];
}): string[] {
  const discovered: string[] = [];
  const add = (rel: string): void => {
    const p = normalizeRel(rel);
    if (!p || isNoisePath(p)) return;
    if (!input.editedFiles.has(p)) {
      input.editedFiles.add(p);
      discovered.push(p);
    }
  };

  if (input.extraPaths) {
    for (const p of input.extraPaths) add(p);
  }
  for (const p of listBashWriteReconciledPaths(input.workspaceRoot)) {
    add(p);
  }
  return discovered;
}

export function requirementCoverageGateEvent(input: {
  turn: number;
  timestamp: string;
  nudgeIndex: number;
  missing: readonly string[];
}): RequirementCoverageGateEvent {
  return {
    kind: "requirement_coverage_gate",
    turn: input.turn,
    timestamp: input.timestamp,
    nudgeIndex: input.nudgeIndex,
    missing: [...input.missing],
  };
}

/**
 * Evaluate the pre-completion requirement coverage gate.
 *
 * Returns a gap when required existing files are untouched and the nudge
 * budget for that missing set is not exhausted. Returns null (zero overhead
 * on the nudge path) when every required file was already modified.
 */
export function evaluateRequirementCoverageGate(input: {
  userPrompt: string;
  workspaceRoot: string;
  state: RequirementCoverageGateState;
  /** In-memory edited paths observed this run (edit_file / write_file / bash). */
  editedFiles?: ReadonlySet<string> | readonly string[];
  /** Optional precomputed git-diff paths (avoids a second git spawn). */
  actualDiffPaths?: readonly string[];
  maxNudges?: number;
  isCodingTask?: boolean;
}): RequirementCoverageGap | null {
  if (input.isCodingTask === false) return null;

  const required = extractRequiredExistingFiles(
    input.userPrompt,
    input.workspaceRoot,
  );
  // No explicit deliverables → nothing to gate (zero overhead on clean /
  // free-form prompts).
  if (required.length === 0) return null;

  const modified = new Set<string>();
  const addModified = (rel: string): void => {
    const p = normalizeRel(rel);
    if (p) modified.add(p);
  };

  if (input.editedFiles instanceof Set) {
    for (const p of input.editedFiles) addModified(p);
  } else if (Array.isArray(input.editedFiles)) {
    for (const p of input.editedFiles) addModified(p);
  }

  // X10-A: prefer explicit actualDiffPaths; otherwise reconcile via git
  // porcelain / diff --name-only so bash-written files are visible even when
  // in-memory editedFiles missed them. Safe empty fallback outside git.
  const diffPaths =
    input.actualDiffPaths ??
    listBashWriteReconciledPaths(input.workspaceRoot);
  for (const p of diffPaths) addModified(p);

  const missing = required.filter((p) => !modified.has(p));
  // All required files already touched → zero overhead (do not nudge).
  if (missing.length === 0) return null;

  const max = Math.max(
    1,
    Math.min(2, input.maxNudges ?? REQUIREMENT_COVERAGE_NUDGE_LIMIT),
  );
  if (input.state.nudgesTriggered >= max) return null;

  const fp = fingerprintMissing(missing);
  if (input.state.lastMissingFingerprint === fp) {
    if (input.state.nudgesForCurrentMissing >= max) return null;
  } else {
    input.state.lastMissingFingerprint = fp;
    input.state.nudgesForCurrentMissing = 0;
  }

  input.state.nudgesTriggered += 1;
  input.state.nudgesForCurrentMissing += 1;

  return {
    reason: "required_existing_files_untouched",
    message: formatRequirementCoverageGapMessage(missing),
    missing,
    required,
    modified: [...modified].sort(),
  };
}
