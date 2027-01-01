/**
 * Milestone X12-D — GitEtiquette
 *
 * Staged-area protection: snapshot pre-existing `git diff --cached --name-only`
 * paths and warn/guard before agent mutations clobber user-staged files.
 *
 * Commit-style detector: inspect recent `git log` subjects for Conventional
 * Commits (`feat:`, `fix:`, …) and format suggested commit messages plus an
 * optional `Co-authored-by` trailer cleanly.
 */

import { spawnSync } from "node:child_process";

export type ConventionalCommitType =
  | "feat"
  | "fix"
  | "docs"
  | "style"
  | "refactor"
  | "perf"
  | "test"
  | "build"
  | "ci"
  | "chore"
  | "revert";

export const CONVENTIONAL_COMMIT_TYPES: readonly ConventionalCommitType[] = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
] as const;

export interface GitRunnerResult {
  status: number;
  stdout: string;
  stderr: string;
}

export type GitRunner = (
  args: readonly string[],
  cwd: string,
) => GitRunnerResult;

export interface StagedSnapshot {
  /** Absolute or repo-relative paths from `git diff --cached --name-only`. */
  paths: string[];
  capturedAtMs: number;
  cwd: string;
}

export type StagedGuardMode = "warn" | "block";

export interface StagedGuardResult {
  ok: boolean;
  mode: StagedGuardMode;
  /** Intersection of intended mutation paths and the staged snapshot. */
  conflictingPaths: string[];
  warnings: string[];
  /** True when mode=block and conflicts exist. */
  blocked: boolean;
}

export interface CommitStyleReport {
  conventional: boolean;
  /** Fraction of inspected subjects that matched Conventional Commits. */
  conventionalRatio: number;
  types: ConventionalCommitType[];
  samples: string[];
  /** Most common conventional type, when any were found. */
  dominantType?: ConventionalCommitType;
  /** Suggested default type for the next commit. */
  suggestedType: ConventionalCommitType;
}

export interface FormatCommitMessageInput {
  type?: ConventionalCommitType | string;
  scope?: string;
  /** Imperative subject without trailing period. */
  subject: string;
  body?: string;
  /** Breaking-change footer description (adds `!` and BREAKING CHANGE). */
  breaking?: string;
  /** Emails or "Name <email>" entries for Co-authored-by trailers. */
  coAuthors?: readonly string[];
  /** Force conventional formatting even when style detector said otherwise. */
  forceConventional?: boolean;
  style?: CommitStyleReport;
}

export interface GitEtiquetteOptions {
  gitRunner?: GitRunner;
  now?: () => number;
  /** Default guard mode when not specified per call (default "warn"). */
  defaultGuardMode?: StagedGuardMode;
}

const CONVENTIONAL_RE =
  /^(?<type>feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\((?<scope>[^)]+)\))?(?<breaking>!)?:\s+(?<subject>.+)$/u;

function defaultGitRunner(args: readonly string[], cwd: string): GitRunnerResult {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    timeout: 5000,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function normalizeRel(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\.\//u, "");
}

function parseCoAuthor(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^.+\s+<[^>]+>$/u.test(trimmed)) return trimmed;
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(trimmed)) {
    return `Co-Author <${trimmed}>`;
  }
  return trimmed;
}

export function parseConventionalSubject(
  subject: string,
): {
  type: ConventionalCommitType;
  scope?: string;
  breaking: boolean;
  subject: string;
} | null {
  const match = CONVENTIONAL_RE.exec(subject.trim());
  if (!match?.groups) return null;
  const type = match.groups["type"] as ConventionalCommitType;
  const scope = match.groups["scope"];
  const breaking = Boolean(match.groups["breaking"]);
  const rest = (match.groups["subject"] ?? "").trim();
  return {
    type,
    ...(scope ? { scope } : {}),
    breaking,
    subject: rest,
  };
}

export class GitEtiquette {
  private readonly git: GitRunner;
  private readonly now: () => number;
  private readonly defaultGuardMode: StagedGuardMode;
  private snapshot: StagedSnapshot | null = null;

  constructor(options: GitEtiquetteOptions = {}) {
    this.git = options.gitRunner ?? defaultGitRunner;
    this.now = options.now ?? Date.now;
    this.defaultGuardMode = options.defaultGuardMode ?? "warn";
  }

  /** Snapshot currently staged paths before the agent mutates the tree. */
  snapshotStaged(cwd: string): StagedSnapshot {
    const result = this.git(["diff", "--cached", "--name-only", "-z"], cwd);
    let paths: string[] = [];
    if (result.status === 0) {
      paths = result.stdout
        .split("\0")
        .map((p) => p.trim())
        .filter(Boolean)
        .map(normalizeRel);
    } else {
      // Fallback without -z for stub runners.
      const fallback = this.git(["diff", "--cached", "--name-only"], cwd);
      paths = fallback.stdout
        .split(/\r?\n/u)
        .map((p) => p.trim())
        .filter(Boolean)
        .map(normalizeRel);
    }
    // Deduplicate while preserving order.
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const p of paths) {
      if (seen.has(p)) continue;
      seen.add(p);
      unique.push(p);
    }
    this.snapshot = {
      paths: unique,
      capturedAtMs: this.now(),
      cwd,
    };
    return this.snapshot;
  }

  getStagedSnapshot(): StagedSnapshot | null {
    return this.snapshot;
  }

  /**
   * Warn or block when intended mutation paths intersect the staged snapshot.
   * Call after `snapshotStaged`. Paths are compared as normalized relative paths.
   */
  guardMutations(
    intendedPaths: readonly string[],
    options: { mode?: StagedGuardMode; cwd?: string } = {},
  ): StagedGuardResult {
    const mode = options.mode ?? this.defaultGuardMode;
    if (!this.snapshot) {
      return {
        ok: true,
        mode,
        conflictingPaths: [],
        warnings: [
          "No staged snapshot captured; call snapshotStaged() before mutating.",
        ],
        blocked: false,
      };
    }
    if (options.cwd && options.cwd !== this.snapshot.cwd) {
      return {
        ok: false,
        mode,
        conflictingPaths: [],
        warnings: [
          `Staged snapshot cwd (${this.snapshot.cwd}) differs from guard cwd (${options.cwd}).`,
        ],
        blocked: mode === "block",
      };
    }
    const staged = new Set(this.snapshot.paths);
    const conflictingPaths = intendedPaths
      .map(normalizeRel)
      .filter((p) => staged.has(p));
    // Stable unique
    const uniq = [...new Set(conflictingPaths)];
    if (uniq.length === 0) {
      return {
        ok: true,
        mode,
        conflictingPaths: [],
        warnings: [],
        blocked: false,
      };
    }
    const warnings = [
      `Agent mutation would clobber ${uniq.length} user-staged path(s): ${uniq.join(", ")}`,
      "Restore or unstage those paths before applying agent edits, or re-stage intentionally after review.",
    ];
    const blocked = mode === "block";
    return {
      ok: !blocked,
      mode,
      conflictingPaths: uniq,
      warnings,
      blocked,
    };
  }

  /** Inspect recent commit subjects for Conventional Commits adoption. */
  detectCommitStyle(
    cwd: string,
    options: { limit?: number } = {},
  ): CommitStyleReport {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
    const result = this.git(
      ["log", `-n${limit}`, "--pretty=format:%s"],
      cwd,
    );
    const samples =
      result.status === 0
        ? result.stdout
            .split(/\r?\n/u)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const types: ConventionalCommitType[] = [];
    let conventionalCount = 0;
    for (const subject of samples) {
      const parsed = parseConventionalSubject(subject);
      if (parsed) {
        conventionalCount += 1;
        types.push(parsed.type);
      }
    }
    const conventionalRatio =
      samples.length === 0 ? 0 : conventionalCount / samples.length;
    const counts = new Map<ConventionalCommitType, number>();
    for (const t of types) {
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    let dominantType: ConventionalCommitType | undefined;
    let best = 0;
    for (const [t, n] of counts) {
      if (n > best) {
        best = n;
        dominantType = t;
      }
    }
    const conventional = conventionalRatio >= 0.5 && conventionalCount > 0;
    return {
      conventional,
      conventionalRatio,
      types: [...new Set(types)],
      samples,
      ...(dominantType ? { dominantType } : {}),
      suggestedType: dominantType ?? "chore",
    };
  }

  /**
   * Format a commit message. When the repo uses Conventional Commits (or
   * `forceConventional` is set), emits `type(scope): subject` with optional
   * body / BREAKING CHANGE / Co-authored-by trailers.
   */
  formatCommitMessage(input: FormatCommitMessageInput): string {
    const style = input.style;
    const useConventional =
      input.forceConventional === true ||
      style?.conventional === true ||
      Boolean(input.type);

    const subjectRaw = input.subject.trim().replace(/\.$/u, "");
    let header: string;
    if (useConventional) {
      const type = (
        input.type ??
        style?.suggestedType ??
        "chore"
      )
        .toString()
        .trim()
        .toLowerCase();
      const scope = input.scope?.trim();
      const bang = input.breaking ? "!" : "";
      header = scope
        ? `${type}(${scope})${bang}: ${subjectRaw}`
        : `${type}${bang}: ${subjectRaw}`;
    } else {
      header = subjectRaw;
    }

    const parts: string[] = [header];
    const body = input.body?.trim();
    if (body) {
      parts.push("");
      parts.push(body);
    }
    if (input.breaking?.trim()) {
      parts.push("");
      parts.push(`BREAKING CHANGE: ${input.breaking.trim()}`);
    }
    const coAuthors = (input.coAuthors ?? [])
      .map(parseCoAuthor)
      .filter(Boolean);
    if (coAuthors.length > 0) {
      parts.push("");
      for (const author of coAuthors) {
        const line = author.startsWith("Co-authored-by:")
          ? author
          : `Co-authored-by: ${author}`;
        parts.push(line);
      }
    }
    return parts.join("\n");
  }
}

/**
 * X13-D — staged-area protection stays a callable guard.
 *
 * The backend does create commits (`commitGitWorkingTree`, worktree
 * `commitOwnedChanges`, delegation patch snapshots). Those call sites are
 * outside this milestone's edit boundary, so this module does not wrap them
 * and never runs `git commit`. Call `snapshotStaged` + `guardMutations`, or
 * `guardStagedPaths`, before a caller commits.
 */
export const GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY = {
  appliedToLiveCommitPath: false as const,
  callSites: [
    "services/git-context-service.ts#commitGitWorkingTree",
    "services/agent-tool-loop/sandbox/worktree-manager.ts#commitOwnedChanges",
    "services/agent-tool-loop/delegation/patch-collector.ts",
  ],
  reason:
    "Project OS creates local commits from git-context-service and worktree helpers. Those files are outside the X13-D backend wiring boundary, so GitEtiquette is not invoked on that path. Use snapshotStaged() and guardMutations() (or the devtool git-guard CLI / POST /api/devtool/git-etiquette/guard) before a commit. This guard never runs git commit.",
} as const;

/**
 * Snapshot the index when needed, then warn or block paths that intersect it.
 * Does not stage, unstage, or commit.
 */
export function guardStagedPaths(
  etiquette: GitEtiquette,
  cwd: string,
  intendedPaths: readonly string[],
  mode?: StagedGuardMode,
): StagedGuardResult {
  const existing = etiquette.getStagedSnapshot();
  if (!existing || existing.cwd !== cwd) {
    etiquette.snapshotStaged(cwd);
  }
  return etiquette.guardMutations(intendedPaths, {
    ...(mode ? { mode } : {}),
    cwd,
  });
}
