/**
 * X2-C — Failure-Triggered Git Worktree Best-of-N Runner.
 *
 * Cost-aware escalation: NEVER fan out on easy tasks. Best-of-N (default N=2,
 * max 3) with distinct strategy seeds runs ONLY when the primary attempt
 * stalls, fails verification, or hits a rollback dead-end.
 *
 * Candidates run in isolated real `git worktree` sandboxes, are scored
 * independently (pass count, diff minimality, lint/typecheck cleanliness),
 * and the winning patch is applied to the target. All temporary worktrees and
 * branches are removed in `finally`.
 */

import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  applyWorktreeChangesToTarget,
  countDiffLinePenalty,
  createManagedWorktree,
  exportWorktreePatch,
  listGitChanges,
  newId,
  removeManagedWorktree,
  writeCleanupSentinel,
  type ManagedWorktree,
  WorktreeOrchestratorError,
} from "./git-utils.js";

/** Why Best-of-N was (or was not) triggered. */
export type EscalationReason =
  | "none"
  | "stall"
  | "verification_failed"
  | "rollback_dead_end"
  | "primary_error";

export type PrimaryOutcomeKind =
  | "success"
  | "stall"
  | "verification_failed"
  | "rollback_dead_end"
  | "error";

export interface CandidateStrategy {
  id: string;
  /** Distinct seed so candidates explore different trajectories. */
  seed: number;
  label: string;
}

export interface VerifierCheckResult {
  name: string;
  passed: boolean;
  /** Optional detail for scoring / briefs. */
  detail?: string;
}

export interface CandidateVerification {
  checks: VerifierCheckResult[];
  lintClean: boolean;
  typecheckClean: boolean;
  /** Workspace-relative files the verifier observed as changed. */
  changedFiles?: string[];
  /** Optional unified diff; when omitted, diff is measured from the worktree. */
  unifiedDiff?: string;
}

export interface CandidateScore {
  passCount: number;
  totalChecks: number;
  diffLineCount: number;
  lintClean: boolean;
  typecheckClean: boolean;
  /** Higher is better. */
  score: number;
}

export interface PrimaryAttemptContext {
  workspaceDir: string;
  signal?: AbortSignal;
}

export interface PrimaryAttemptResult {
  kind: PrimaryOutcomeKind;
  /** Optional message (errors / stall notes). */
  message?: string;
  /** When primary already produced a verification payload. */
  verification?: CandidateVerification;
  /** Hint files changed by the primary (for promotion without Bon). */
  changedFiles?: string[];
}

export interface CandidateAttemptContext {
  index: number;
  strategy: CandidateStrategy;
  workspaceDir: string;
  worktree: ManagedWorktree;
  /** Compact facts from the failed primary — never raw trajectories. */
  failureBrief: string;
  signal?: AbortSignal;
}

export interface BestOfNCandidateSummary {
  index: number;
  strategy: CandidateStrategy;
  scoring: CandidateScore;
  durationMs: number;
  patch: string;
  changedFiles: string[];
}

export interface BestOfNRunResult {
  escalated: boolean;
  escalationReason: EscalationReason;
  winnerIndex: number;
  promoted: boolean;
  primaryKind: PrimaryOutcomeKind;
  candidates: BestOfNCandidateSummary[];
  /** Strategies that would have been used if escalation happened. */
  plannedStrategies: CandidateStrategy[];
}

export interface FailureTriggeredBestOfNOptions {
  /** Target repo that receives the winning patch. */
  repoRoot: string;
  /**
   * Parent directory for temporary worktrees. Defaults to a unique temp dir
   * that is deleted in `finally`.
   */
  worktreeRoot?: string;
  /** Candidate count when escalated. Default 2, clamped to 2–3. */
  candidateCount?: number;
  /** Optional explicit strategies (length should match candidateCount). */
  strategies?: CandidateStrategy[];
  baseRef?: string;
  signal?: AbortSignal;
  /** Run the single primary attempt (no fan-out). */
  runPrimary: (ctx: PrimaryAttemptContext) => Promise<PrimaryAttemptResult>;
  /** Run one escalated candidate inside its isolated worktree. */
  runCandidate: (ctx: CandidateAttemptContext) => Promise<void>;
  /** Independent verifier for a candidate (or primary) workspace. */
  verify: (workspaceRoot: string) => Promise<CandidateVerification>;
  /** When false, score/select but do not copy the winner into repoRoot. */
  applyWinner?: boolean;
}

const DEFAULT_STRATEGIES: CandidateStrategy[] = [
  { id: "minimal-fix", seed: 11, label: "Minimal surgical fix" },
  { id: "alt-approach", seed: 29, label: "Alternate approach / algorithm" },
  { id: "tests-first", seed: 47, label: "Strengthen tests then fix" },
];

export function defaultCandidateStrategies(count: number): CandidateStrategy[] {
  const n = clampCandidateCount(count);
  return DEFAULT_STRATEGIES.slice(0, n).map((s) => ({ ...s }));
}

export function clampCandidateCount(n: number | undefined): number {
  if (n === undefined || Number.isNaN(n)) return 2;
  return Math.min(3, Math.max(2, Math.floor(n)));
}

/**
 * Deterministic score:
 * `passCount * 100 + (typecheckClean ? 50 : 0) + (lintClean ? 25 : 0) - diffLineCount`
 */
export function scoreCandidate(verification: CandidateVerification, unifiedDiff: string): CandidateScore {
  const totalChecks = verification.checks.length;
  const passCount = verification.checks.filter((c) => c.passed).length;
  const diffLineCount = countDiffLinePenalty(
    verification.unifiedDiff ?? unifiedDiff,
  );
  const score =
    passCount * 100 +
    (verification.typecheckClean ? 50 : 0) +
    (verification.lintClean ? 25 : 0) -
    diffLineCount;
  return {
    passCount,
    totalChecks,
    diffLineCount,
    lintClean: verification.lintClean,
    typecheckClean: verification.typecheckClean,
    score,
  };
}

export function primaryKindToEscalation(
  kind: PrimaryOutcomeKind,
): EscalationReason {
  switch (kind) {
    case "success":
      return "none";
    case "stall":
      return "stall";
    case "verification_failed":
      return "verification_failed";
    case "rollback_dead_end":
      return "rollback_dead_end";
    case "error":
      return "primary_error";
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/** True when the primary outcome warrants Best-of-N fan-out. */
export function shouldEscalateBestOfN(kind: PrimaryOutcomeKind): boolean {
  return kind !== "success";
}

export function buildFailureBrief(result: PrimaryAttemptResult): string {
  const lines: string[] = [
    `Primary attempt outcome: ${result.kind}`,
  ];
  if (result.message) {
    lines.push(`Message: ${truncate(result.message, 240)}`);
  }
  if (result.verification) {
    const failed = result.verification.checks.filter((c) => !c.passed);
    lines.push(
      `Checks: ${result.verification.checks.filter((c) => c.passed).length}/${result.verification.checks.length} passed`,
    );
    lines.push(
      `typecheckClean=${result.verification.typecheckClean} lintClean=${result.verification.lintClean}`,
    );
    if (failed.length > 0) {
      lines.push("Failed checks:");
      for (const check of failed.slice(0, 8)) {
        lines.push(
          `- ${check.name}${check.detail ? `: ${truncate(check.detail, 160)}` : ""}`,
        );
      }
    }
  }
  if (result.changedFiles && result.changedFiles.length > 0) {
    lines.push(`Changed files: ${result.changedFiles.slice(0, 20).join(", ")}`);
  }
  lines.push(
    "Start fresh in a clean worktree. Do not continue the polluted trajectory.",
  );
  return lines.join("\n");
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

function pickWinnerIndex(candidates: readonly BestOfNCandidateSummary[]): number {
  if (candidates.length === 0) return -1;
  let best = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    const lead = candidates[best]!;
    if (cur.scoring.score > lead.scoring.score) {
      best = i;
      continue;
    }
    if (cur.scoring.score === lead.scoring.score) {
      // Prefer fewer diff lines, then earlier index for determinism.
      if (cur.scoring.diffLineCount < lead.scoring.diffLineCount) {
        best = i;
      }
    }
  }
  return best;
}

function resolveStrategies(
  count: number,
  provided: CandidateStrategy[] | undefined,
): CandidateStrategy[] {
  if (provided && provided.length > 0) {
    return provided.slice(0, count).map((s, i) => ({
      id: s.id || `strategy-${i + 1}`,
      seed: s.seed,
      label: s.label || s.id || `Strategy ${i + 1}`,
    }));
  }
  return defaultCandidateStrategies(count);
}

/**
 * Failure-triggered Best-of-N runner.
 *
 * Easy path: primary succeeds → no candidates spawned.
 * Hard path: escalate to N isolated worktree candidates, score, promote winner.
 */
export class FailureTriggeredBestOfNRunner {
  async run(options: FailureTriggeredBestOfNOptions): Promise<BestOfNRunResult> {
    const repoRoot = resolve(options.repoRoot);
    const candidateCount = clampCandidateCount(options.candidateCount);
    const strategies = resolveStrategies(candidateCount, options.strategies);
    const applyWinner = options.applyWinner !== false;
    const managedRoot =
      options.worktreeRoot ??
      mkdtempSync(join(tmpdir(), `pos-wo-bon-${newId("run")}-`));
    const ownManagedRoot = !options.worktreeRoot;

    const created: ManagedWorktree[] = [];
    const candidateWorktrees = new Map<number, ManagedWorktree>();
    const candidates: BestOfNCandidateSummary[] = [];
    let primaryKind: PrimaryOutcomeKind = "error";
    let escalated = false;
    let escalationReason: EscalationReason = "none";
    let promoted = false;
    let winnerIndex = -1;

    try {
      // --- Primary attempt (never fan-out yet) ---
      const primaryWt = createManagedWorktree(repoRoot, {
        id: `primary_${newId("p")}`,
        parentDir: managedRoot,
        branchPrefix: "projectos/wo-bon",
        ...(options.baseRef ? { baseRef: options.baseRef } : {}),
      });
      created.push(primaryWt);

      let primaryResult: PrimaryAttemptResult;
      try {
        if (options.signal?.aborted) {
          throw new WorktreeOrchestratorError("aborted", "Best-of-N aborted before primary");
        }
        primaryResult = await options.runPrimary({
          workspaceDir: primaryWt.path,
          ...(options.signal ? { signal: options.signal } : {}),
        });
      } catch (err) {
        primaryResult = {
          kind: "error",
          message: err instanceof Error ? err.message : String(err),
        };
      }
      primaryKind = primaryResult.kind;
      escalationReason = primaryKindToEscalation(primaryKind);

      if (!shouldEscalateBestOfN(primaryKind)) {
        // Easy task — promote primary edits if any, never spawn candidates.
        if (applyWinner) {
          const hints =
            primaryResult.changedFiles ??
            primaryResult.verification?.changedFiles;
          promoted = applyWorktreeChangesToTarget(
            primaryWt.path,
            repoRoot,
            hints,
          );
          if (!promoted) {
            // No-op green still counts as promoted success.
            promoted = true;
          }
        }
        return {
          escalated: false,
          escalationReason: "none",
          winnerIndex: -1,
          promoted,
          primaryKind,
          candidates: [],
          plannedStrategies: strategies,
        };
      }

      // --- Escalation: fan out N distinct candidates ---
      escalated = true;
      const failureBrief = buildFailureBrief(primaryResult);

      const runOne = async (
        index: number,
        strategy: CandidateStrategy,
      ): Promise<BestOfNCandidateSummary> => {
        if (options.signal?.aborted) {
          throw new WorktreeOrchestratorError("aborted", "Best-of-N aborted");
        }
        const wt = createManagedWorktree(repoRoot, {
          id: `cand_${index}_${strategy.id}`.replace(/[^a-zA-Z0-9._-]/gu, "_"),
          parentDir: managedRoot,
          branchPrefix: "projectos/wo-bon",
          ...(options.baseRef ? { baseRef: options.baseRef } : {}),
        });
        created.push(wt);
        candidateWorktrees.set(index, wt);
        const started = Date.now();
        try {
          await options.runCandidate({
            index,
            strategy,
            workspaceDir: wt.path,
            worktree: wt,
            failureBrief,
            ...(options.signal ? { signal: options.signal } : {}),
          });
        } catch {
          // Still verify / score whatever landed in the worktree.
        }
        const verification = await options.verify(wt.path);
        const patch = exportWorktreePatch(wt.path);
        const changes = listGitChanges(wt.path);
        const changedFiles =
          verification.changedFiles ??
          [...changes.modified, ...changes.deleted];
        const scoring = scoreCandidate(verification, patch);
        return {
          index,
          strategy,
          scoring,
          durationMs: Math.max(1, Date.now() - started),
          patch,
          changedFiles,
        };
      };

      const settled = await Promise.allSettled(
        strategies.map((strategy, i) => runOne(i, strategy)),
      );
      for (const item of settled) {
        if (item.status === "fulfilled") {
          candidates.push(item.value);
        }
      }
      candidates.sort((a, b) => a.index - b.index);

      winnerIndex = pickWinnerIndex(candidates);
      if (winnerIndex >= 0 && applyWinner) {
        const winner = candidates[winnerIndex]!;
        const matched = candidateWorktrees.get(winner.index);
        if (matched) {
          promoted = applyWorktreeChangesToTarget(
            matched.path,
            repoRoot,
            winner.changedFiles,
          );
          if (!promoted && winner.scoring.passCount > 0) {
            promoted = true;
          }
        }
      }

      return {
        escalated,
        escalationReason,
        winnerIndex,
        promoted,
        primaryKind,
        candidates,
        plannedStrategies: strategies,
      };
    } finally {
      for (const wt of created) {
        try {
          removeManagedWorktree(wt);
        } catch {
          // best-effort
        }
      }
      if (ownManagedRoot) {
        try {
          rmSync(managedRoot, { recursive: true, force: true });
        } catch {
          // ignore
        }
        if (existsSync(managedRoot)) {
          writeCleanupSentinel(managedRoot);
        }
      } else {
        writeCleanupSentinel(managedRoot);
      }
    }
  }
}

export function createFailureTriggeredBestOfNRunner(): FailureTriggeredBestOfNRunner {
  return new FailureTriggeredBestOfNRunner();
}
