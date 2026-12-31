/**
 * Path C V9-2 — Conditional Git-Native Best-of-N Worktree Escalation Runner.
 *
 * Zero-overhead fast path: Attempt 1 in an isolated worktree; promote immediately
 * when DiffVerifier is 100% green (no extra LLM calls).
 *
 * Escalation path (only when Attempt 1 fails and maxAttempts > 1): spawn the next
 * attempt in a fresh clean-slate worktree from the original base, passing only a
 * concise structured `priorFailureBrief` — never the polluted tool trajectory.
 *
 * Modes: `conditional` (default, cost-efficient) | `parallel` (simultaneous race).
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

import {
  formatVerificationReportSummary,
  runWorkspaceVerification,
  type VerificationReport,
} from "../agent-tool-loop/verifier/index.js";

export type BestOfNMode = "conditional" | "parallel";

/** Concise structured facts from a failed attempt — never raw trajectories. */
export interface PriorFailureBrief {
  attempt: number;
  failedChecks: string[];
  typecheckErrors: Array<{
    path: string;
    line: number;
    column: number;
    code?: string;
    message: string;
  }>;
  testFailures: Array<{
    path?: string;
    name?: string;
    message: string;
  }>;
  modifiedFiles: string[];
  summary: string;
  /** Explicit guidance on what NOT to repeat. */
  avoidRepeating: string[];
}

export interface BestOfNCandidateSummary {
  attempt: number;
  passed: boolean;
  tscClean: boolean;
  score: number;
  durationMs: number;
  summary: string;
}

export interface BestOfNResult {
  winnerIndex: number;
  attemptsRun: number;
  escalated: boolean;
  promoted: boolean;
  candidates: BestOfNCandidateSummary[];
}

export interface BestOfNAttemptContext {
  attempt: number;
  workspaceDir: string;
  priorFailureBrief?: PriorFailureBrief;
  signal?: AbortSignal;
}

export interface BestOfNWorktreeRunnerOptions {
  /** Target workspace that receives the winning patch. */
  targetWorkspace: string;
  /** Max attempts (clamped to 1–3). Default 1. */
  maxAttempts?: number;
  /** Default `"conditional"` for cost efficiency. */
  mode?: BestOfNMode;
  /** Run one attempt inside the given isolated workspace. */
  runAttempt: (ctx: BestOfNAttemptContext) => Promise<void>;
  /**
   * Optional verification override (tests). Defaults to
   * {@link runWorkspaceVerification} (tsc --noEmit + tests).
   */
  verify?: (workspaceRoot: string) => Promise<VerificationReport>;
  /** Git base ref when target is a repo (default `HEAD`). */
  baseRef?: string;
  signal?: AbortSignal;
  /** Cap error / failure snippets in priorFailureBrief (default 12). */
  maxBriefItems?: number;
}

export interface IsolatedWorkspace {
  path: string;
  kind: "git-worktree" | "temp-copy";
  /** Internal git repo root used for `git worktree remove` (git-worktree only). */
  gitRoot?: string;
}

interface InternalCandidate {
  attempt: number;
  workspace: IsolatedWorkspace;
  report: VerificationReport;
  score: number;
  durationMs: number;
  passed: boolean;
  tscClean: boolean;
  summary: string;
}

const SKIP_COPY_NAMES = new Set([
  ".git",
  "node_modules",
  ".projectos",
  ".DS_Store",
]);

function runGit(
  cwd: string,
  args: readonly string[],
): { ok: boolean; stdout: string; stderr: string; status: number | null } {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    // Do NOT trim leading whitespace — `git status --porcelain` uses a
    // leading space in the XY status column (e.g. ` M path`).
    stdout: (result.stdout ?? "").replace(/\n$/u, ""),
    stderr: (result.stderr ?? "").trim(),
    status: result.status,
  };
}

export function isGitRepository(workspaceRoot: string): boolean {
  const root = resolve(workspaceRoot);
  if (!existsSync(root)) return false;
  return runGit(root, ["rev-parse", "--is-inside-work-tree"]).ok;
}

/** Count +/- hunk lines in a unified diff (excludes file headers). */
export function countDiffLinePenalty(unifiedDiff: string): number {
  let n = 0;
  for (const line of unifiedDiff.split("\n")) {
    if (!line) continue;
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+") || line.startsWith("-")) n += 1;
  }
  return n;
}

/**
 * Deterministic candidate score:
 * `(verifiedPass ? 1000 : 0) + (tscClean ? 200 : 0) + testsPassedCount * 10
 *  - testsFailedCount * 20 - diffLinePenalty`
 */
export function scoreBestOfNCandidate(report: VerificationReport): number {
  const verifiedPass = report.passed;
  const tscClean = report.typecheckErrors.length === 0;
  const testsFailedCount = report.testFailures.length;
  // VerificationReport only surfaces failures; treat a green non-skipped test
  // gate as a single synthetic "passed suite" unit for ranking.
  const testsPassedCount =
    !report.testsSkipped && testsFailedCount === 0 ? 1 : 0;
  const diffLinePenalty = countDiffLinePenalty(report.diffSummary.unifiedDiff);
  return (
    (verifiedPass ? 1000 : 0) +
    (tscClean ? 200 : 0) +
    testsPassedCount * 10 -
    testsFailedCount * 20 -
    diffLinePenalty
  );
}

export function buildPriorFailureBrief(
  attempt: number,
  report: VerificationReport,
  maxItems = 12,
): PriorFailureBrief {
  const failedChecks: string[] = [];
  if (report.typecheckErrors.length > 0) failedChecks.push("tsc");
  if (report.testFailures.length > 0) failedChecks.push("tests");
  if (!report.passed && failedChecks.length === 0) failedChecks.push("verification");

  const typecheckErrors = report.typecheckErrors.slice(0, maxItems).map((err) => ({
    path: err.path,
    line: err.line,
    column: err.column,
    ...(err.code ? { code: err.code } : {}),
    message: truncate(err.message, 240),
  }));

  const testFailures = report.testFailures.slice(0, maxItems).map((fail) => ({
    ...(fail.path ? { path: fail.path } : {}),
    ...(fail.name ? { name: fail.name } : {}),
    message: truncate(fail.message, 240),
  }));

  const modifiedFiles = report.diffSummary.changedFiles.slice(0, 40);

  const avoidRepeating: string[] = [
    "Do not continue from the previous polluted tool trajectory — start fresh.",
  ];
  if (typecheckErrors.length > 0) {
    avoidRepeating.push(
      "Do not ignore tsc --noEmit failures; fix exactOptionalPropertyTypes / type errors before stopping.",
    );
  }
  if (testFailures.length > 0) {
    avoidRepeating.push(
      "Do not claim success while listed tests still fail; re-run and clear them.",
    );
  }
  if (modifiedFiles.length === 0) {
    avoidRepeating.push(
      "Previous attempt produced no meaningful diff — make concrete file edits that satisfy the task.",
    );
  }

  return {
    attempt,
    failedChecks,
    typecheckErrors,
    testFailures,
    modifiedFiles,
    summary: formatVerificationReportSummary(report),
    avoidRepeating,
  };
}

/** Render a brief as a compact prompt appendix (for eval / agent runners). */
export function formatPriorFailureBriefForPrompt(brief: PriorFailureBrief): string {
  const lines: string[] = [
    `## Prior attempt ${brief.attempt} failed verification (clean-slate retry)`,
    `Summary: ${brief.summary}`,
    `Failed checks: ${brief.failedChecks.join(", ") || "(none)"}`,
    `Modified files: ${brief.modifiedFiles.join(", ") || "(none)"}`,
  ];
  if (brief.typecheckErrors.length > 0) {
    lines.push("", "Typecheck errors:");
    for (const err of brief.typecheckErrors) {
      const code = err.code ? ` ${err.code}` : "";
      lines.push(`- ${err.path}:${err.line}:${err.column}${code}: ${err.message}`);
    }
  }
  if (brief.testFailures.length > 0) {
    lines.push("", "Test failures:");
    for (const fail of brief.testFailures) {
      const loc = fail.path ?? fail.name ?? "test";
      lines.push(`- ${loc}: ${fail.message}`);
    }
  }
  lines.push("", "Avoid repeating:");
  for (const tip of brief.avoidRepeating) {
    lines.push(`- ${tip}`);
  }
  lines.push(
    "",
    "Apply a minimal correct fix. Do not restate the whole task.",
  );
  return lines.join("\n");
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

function newIsolationId(): string {
  return `bon_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

function copyWorkspaceTree(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, {
    recursive: true,
    filter: (source) => {
      const name = source.split(/[/\\]/u).pop() ?? "";
      return !SKIP_COPY_NAMES.has(name);
    },
  });
}

/**
 * Create an isolated workspace for one attempt.
 * Prefers `git worktree add --detach`; falls back to a temp directory copy.
 */
export function createIsolatedAttemptWorkspace(
  targetWorkspace: string,
  attempt: number,
  options: { baseRef?: string; parentDir?: string } = {},
): IsolatedWorkspace {
  const target = resolve(targetWorkspace);
  const parent =
    options.parentDir ??
    mkdtempSync(join(tmpdir(), `pos-bon-${newIsolationId()}-`));
  mkdirSync(parent, { recursive: true });
  const attemptPath = join(parent, `attempt-${attempt}`);

  if (isGitRepository(target)) {
    const baseRef = options.baseRef ?? "HEAD";
    const add = runGit(target, [
      "worktree",
      "add",
      "--detach",
      attemptPath,
      baseRef,
    ]);
    if (!add.ok) {
      // Fall through to temp copy if worktree add fails (e.g. bare edge cases).
      copyWorkspaceTree(target, attemptPath);
      return { path: attemptPath, kind: "temp-copy" };
    }
    return { path: attemptPath, kind: "git-worktree", gitRoot: target };
  }

  copyWorkspaceTree(target, attemptPath);
  return { path: attemptPath, kind: "temp-copy" };
}

export function removeIsolatedAttemptWorkspace(workspace: IsolatedWorkspace): void {
  if (workspace.kind === "git-worktree" && workspace.gitRoot) {
    const removed = runGit(workspace.gitRoot, [
      "worktree",
      "remove",
      "--force",
      workspace.path,
    ]);
    if (!removed.ok && existsSync(workspace.path)) {
      rmSync(workspace.path, { recursive: true, force: true });
      runGit(workspace.gitRoot, ["worktree", "prune"]);
    }
    return;
  }
  if (existsSync(workspace.path)) {
    rmSync(workspace.path, { recursive: true, force: true });
  }
}

interface WorkspaceChangeSet {
  modified: string[];
  deleted: string[];
}

function listGitChanges(workspacePath: string): WorkspaceChangeSet {
  const status = runGit(workspacePath, ["status", "--porcelain", "-uall"]);
  const modified: string[] = [];
  const deleted: string[] = [];
  if (!status.ok) return { modified, deleted };
  for (const raw of status.stdout.split("\n")) {
    const line = raw.replace(/\r$/u, "");
    if (!line || line.length < 4) continue;
    const code = line.slice(0, 2);
    let pathPart = line.slice(3);
    // Rename / copy: `R  old -> new`
    if (pathPart.includes(" -> ")) {
      pathPart = pathPart.split(" -> ").pop()!.trim();
    }
    if (
      (pathPart.startsWith('"') && pathPart.endsWith('"')) ||
      (pathPart.startsWith("'") && pathPart.endsWith("'"))
    ) {
      pathPart = pathPart.slice(1, -1);
    }
    const rel = pathPart.replace(/\\/gu, "/");
    if (!rel || rel === "." || rel === "..") continue;
    // Treat any delete bit as deletion; otherwise modified/added/untracked.
    if (code[0] === "D" || code[1] === "D") {
      deleted.push(rel);
    } else {
      modified.push(rel);
    }
  }
  return {
    modified: [...new Set(modified)].sort(),
    deleted: [...new Set(deleted)].sort(),
  };
}

function walkRelativeFiles(root: string, base = root): string[] {
  const out: string[] = [];
  if (!existsSync(root)) return out;
  for (const entry of readdirSync(root)) {
    if (SKIP_COPY_NAMES.has(entry)) continue;
    const abs = join(root, entry);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...walkRelativeFiles(abs, base));
    } else if (st.isFile()) {
      out.push(relative(base, abs).replace(/\\/gu, "/"));
    }
  }
  return out;
}

/**
 * For temp-copy workspaces without a useful git status, sync every file that
 * differs from the target (content/size) plus new files; delete files that
 * exist in the target but not the candidate (excluding skipped dirs).
 */
function listCopyFallbackChanges(
  candidatePath: string,
  targetPath: string,
): WorkspaceChangeSet {
  const candidateFiles = new Set(walkRelativeFiles(candidatePath));
  const targetFiles = new Set(walkRelativeFiles(targetPath));
  const modified: string[] = [];
  const deleted: string[] = [];

  for (const rel of candidateFiles) {
    const src = join(candidatePath, rel);
    const dest = join(targetPath, rel);
    if (!existsSync(dest)) {
      modified.push(rel);
      continue;
    }
    try {
      const a = statSync(src);
      const b = statSync(dest);
      if (a.size !== b.size) {
        modified.push(rel);
      } else if (!readFileSync(src).equals(readFileSync(dest))) {
        modified.push(rel);
      }
    } catch {
      modified.push(rel);
    }
  }

  for (const rel of targetFiles) {
    if (!candidateFiles.has(rel)) deleted.push(rel);
  }

  return {
    modified: [...new Set(modified)].sort(),
    deleted: [...new Set(deleted)].sort(),
  };
}

/** Promote candidate edits into the target workspace. */
export function promoteCandidateToTarget(
  candidate: IsolatedWorkspace,
  targetWorkspace: string,
  hintChangedFiles?: readonly string[],
): boolean {
  const target = resolve(targetWorkspace);
  let changes: WorkspaceChangeSet;

  if (candidate.kind === "git-worktree" || isGitRepository(candidate.path)) {
    changes = listGitChanges(candidate.path);
    // If git sees nothing but verifier listed files, fall back to those paths.
    if (
      changes.modified.length === 0 &&
      changes.deleted.length === 0 &&
      hintChangedFiles &&
      hintChangedFiles.length > 0
    ) {
      changes = {
        modified: [...hintChangedFiles],
        deleted: [],
      };
    }
  } else {
    changes = listCopyFallbackChanges(candidate.path, target);
  }

  // Prefer verifier hints when porcelain is empty but files were reported.
  if (
    changes.modified.length === 0 &&
    changes.deleted.length === 0 &&
    hintChangedFiles &&
    hintChangedFiles.length > 0
  ) {
    for (const rel of hintChangedFiles) {
      if (existsSync(join(candidate.path, rel))) changes.modified.push(rel);
    }
  }

  if (changes.modified.length === 0 && changes.deleted.length === 0) {
    return false;
  }

  let touched = false;
  for (const rel of changes.deleted) {
    const dest = join(target, rel);
    if (existsSync(dest)) {
      rmSync(dest, { force: true });
      touched = true;
    }
  }

  for (const rel of changes.modified) {
    const src = join(candidate.path, rel);
    if (!existsSync(src)) continue;
    const dest = join(target, rel);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest);
    touched = true;
  }
  return touched;
}

function toCandidateSummary(c: InternalCandidate): BestOfNCandidateSummary {
  return {
    attempt: c.attempt,
    passed: c.passed,
    tscClean: c.tscClean,
    score: c.score,
    durationMs: c.durationMs,
    summary: c.summary,
  };
}

/** True when the isolated workspace has any file edits vs its checkout / target. */
export function workspaceHasEdits(
  workspace: IsolatedWorkspace,
  targetWorkspace: string,
): boolean {
  const target = resolve(targetWorkspace);
  if (workspace.kind === "git-worktree" || isGitRepository(workspace.path)) {
    const changes = listGitChanges(workspace.path);
    if (changes.modified.length > 0 || changes.deleted.length > 0) return true;
  }
  const fallback = listCopyFallbackChanges(workspace.path, target);
  return fallback.modified.length > 0 || fallback.deleted.length > 0;
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof Error) {
    return /abort|timeout|timed.?out|wall.?clock/i.test(err.message);
  }
  if (typeof err === "string") {
    return /abort|timeout|timed.?out|wall.?clock/i.test(err);
  }
  return false;
}

function whenAborted(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (!signal) return;
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

function emptyFailedReport(notes: string[]): VerificationReport {
  return {
    passed: false,
    typecheckErrors: [],
    testFailures: [],
    diffSummary: {
      changedFiles: [],
      unifiedDiff: "",
      truncated: false,
      source: "git",
    },
    durationMs: 0,
    notes,
  };
}

function pickWinnerIndex(candidates: readonly InternalCandidate[]): number {
  if (candidates.length === 0) return -1;
  let best = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    const lead = candidates[best]!;
    if (cur.score > lead.score) {
      best = i;
      continue;
    }
    if (cur.score === lead.score) {
      // Tie-break: prefer earlier attempt for determinism.
      if (cur.attempt < lead.attempt) best = i;
    }
  }
  return best;
}

/**
 * Conditional / parallel Best-of-N escalation runner with git-worktree isolation.
 */
export class BestOfNWorktreeRunner {
  async run(options: BestOfNWorktreeRunnerOptions): Promise<BestOfNResult> {
    const maxAttempts = Math.min(3, Math.max(1, options.maxAttempts ?? 1));
    const mode: BestOfNMode = options.mode ?? "conditional";
    const target = resolve(options.targetWorkspace);
    const maxBriefItems = options.maxBriefItems ?? 12;
    const verify =
      options.verify ??
      ((workspaceRoot: string) =>
        runWorkspaceVerification({
          workspaceRoot,
          typecheck: true,
          runTests: true,
          ...(options.signal ? { signal: options.signal } : {}),
        }));

    const parentDir = mkdtempSync(
      join(tmpdir(), `pos-bon-${newIsolationId()}-`),
    );
    const created: IsolatedWorkspace[] = [];
    const candidates: InternalCandidate[] = [];
    let escalated = false;
    let promoted = false;

    const runOne = async (
      attempt: number,
      priorFailureBrief?: PriorFailureBrief,
    ): Promise<InternalCandidate> => {
      // V11-2: even when already aborted, still create/verify a worktree only if
      // a prior attempt left edits — but a brand-new attempt with an aborted
      // signal has nothing to salvage, so fail closed quickly.
      if (options.signal?.aborted) {
        throw new Error("BestOfNWorktreeRunner aborted");
      }
      const workspace = createIsolatedAttemptWorkspace(target, attempt, {
        ...(options.baseRef ? { baseRef: options.baseRef } : {}),
        parentDir,
      });
      created.push(workspace);
      const started = Date.now();

      let attemptError: unknown;
      let attemptSettled = false;
      const attemptPromise = Promise.resolve()
        .then(() =>
          options.runAttempt({
            attempt,
            workspaceDir: workspace.path,
            ...(priorFailureBrief ? { priorFailureBrief } : {}),
            ...(options.signal ? { signal: options.signal } : {}),
          }),
        )
        .then(
          () => {
            attemptSettled = true;
          },
          (err: unknown) => {
            attemptSettled = true;
            attemptError = err;
          },
        );

      // Race the attempt against AbortSignal so a hung tool loop cannot block
      // salvage verification of an already-green worktree past wall-clock.
      await Promise.race([attemptPromise, whenAborted(options.signal)]);

      const abortedMidFlight =
        Boolean(options.signal?.aborted) && !attemptSettled;

      // V11-2 timeout-safe salvage: if the attempt timed out / aborted AFTER
      // making edits, run a quick deterministic verification before discard.
      // A green worktree (official tests + tsc --noEmit) is a valid winner.
      if (abortedMidFlight) {
        // Detach the still-running attempt; do not await it (may hang forever).
        void attemptPromise;
        const hasEdits = workspaceHasEdits(workspace, target);
        let report: VerificationReport;
        if (hasEdits) {
          try {
            report = await verify(workspace.path);
          } catch (verifyErr) {
            report = emptyFailedReport([
              `salvage verify failed: ${
                verifyErr instanceof Error
                  ? verifyErr.message
                  : String(verifyErr)
              }`,
            ]);
          }
        } else {
          report = emptyFailedReport([
            "attempt aborted mid-flight with no workspace edits",
          ]);
        }
        const score = scoreBestOfNCandidate(report);
        const tscClean = report.typecheckErrors.length === 0;
        const durationMs = Math.max(1, Date.now() - started);
        return {
          attempt,
          workspace,
          report,
          score,
          durationMs,
          passed: report.passed,
          tscClean,
          summary: formatVerificationReportSummary(report),
        };
      }

      // Normal path: attempt settled (success or throw). Verify unless a
      // non-abort error left no salvageable workspace.
      if (
        attemptError &&
        !isAbortLikeError(attemptError) &&
        !options.signal?.aborted
      ) {
        // Still verify when edits exist so partial scoring can pick a winner.
        if (!workspaceHasEdits(workspace, target)) {
          throw attemptError;
        }
      }

      let report: VerificationReport;
      try {
        report = await verify(workspace.path);
      } catch (verifyErr) {
        if (attemptError && !isAbortLikeError(attemptError)) {
          throw attemptError;
        }
        report = emptyFailedReport([
          `verify failed: ${
            verifyErr instanceof Error ? verifyErr.message : String(verifyErr)
          }`,
        ]);
      }

      const score = scoreBestOfNCandidate(report);
      const tscClean = report.typecheckErrors.length === 0;
      const durationMs = Math.max(1, Date.now() - started);
      return {
        attempt,
        workspace,
        report,
        score,
        durationMs,
        passed: report.passed,
        tscClean,
        summary: formatVerificationReportSummary(report),
      };
    };

    try {
      try {
        if (mode === "parallel") {
          const tasks = Array.from({ length: maxAttempts }, (_, i) =>
            runOne(i + 1),
          );
          // Settle each attempt independently so one abort/hang does not wipe
          // siblings that already produced a salvageable worktree.
          const settled = await Promise.allSettled(tasks);
          for (const item of settled) {
            if (item.status === "fulfilled") candidates.push(item.value);
          }
          escalated = maxAttempts > 1;
        } else {
          // Conditional escalation.
          const first = await runOne(1);
          candidates.push(first);

          if (first.passed || maxAttempts <= 1) {
            // Fast path — zero extra attempts.
          } else {
            escalated = true;
            let lastBrief = buildPriorFailureBrief(
              first.attempt,
              first.report,
              maxBriefItems,
            );
            for (let attempt = 2; attempt <= maxAttempts; attempt += 1) {
              if (options.signal?.aborted) break;
              try {
                const next = await runOne(attempt, lastBrief);
                candidates.push(next);
                if (next.passed) break;
                lastBrief = buildPriorFailureBrief(
                  next.attempt,
                  next.report,
                  maxBriefItems,
                );
              } catch (err) {
                // Keep prior candidates (may already be green via salvage).
                if (isAbortLikeError(err) || options.signal?.aborted) break;
                throw err;
              }
            }
          }
        }
      } catch (err) {
        // V11-2: if we already have candidates (incl. salvage-verified), still
        // promote the best one instead of discarding the workspace diff.
        if (candidates.length === 0) throw err;
        if (!isAbortLikeError(err) && !options.signal?.aborted) throw err;
      }

      const winnerIndex = pickWinnerIndex(candidates);
      if (winnerIndex >= 0) {
        const winner = candidates[winnerIndex]!;
        promoted = promoteCandidateToTarget(
          winner.workspace,
          target,
          winner.report.diffSummary.changedFiles,
        );
        // A green no-op (already identical to target) still counts as promoted
        // when verification passed — the target already holds the answer.
        if (!promoted && winner.passed) {
          promoted = true;
        }
      }

      return {
        winnerIndex,
        attemptsRun: candidates.length,
        escalated,
        promoted,
        candidates: candidates.map(toCandidateSummary),
      };
    } finally {
      for (const workspace of created) {
        try {
          removeIsolatedAttemptWorkspace(workspace);
        } catch {
          // Best-effort cleanup.
        }
      }
      try {
        rmSync(parentDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      // Touch a sentinel so empty parent leftovers are easier to spot in tests.
      if (existsSync(parentDir)) {
        try {
          writeFileSync(join(parentDir, ".cleaned"), "1\n", "utf8");
        } catch {
          // ignore
        }
      }
    }
  }
}

export function createBestOfNWorktreeRunner(): BestOfNWorktreeRunner {
  return new BestOfNWorktreeRunner();
}
