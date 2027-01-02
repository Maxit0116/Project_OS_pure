/**
 * X2-C / X6-C — Failure-Triggered Git Worktree Best-of-N Runner.
 *
 * Cost-aware escalation: NEVER fan out on easy tasks. Best-of-N (default N=2,
 * max 3) with distinct strategy seeds runs ONLY when the primary attempt
 * stalls, fails verification, or hits a rollback dead-end.
 *
 * X6-C: on Attempt 1 failure, candidates receive only a ≤200-token Anti-Pattern
 * Brief (never the bloated primary transcript) inside a fresh isolated
 * worktree. Ranking prefers passing tests + zero protected-path violations +
 * clean semantic diff over partial pass, then lower token cost. Losing
 * worktrees are cleaned on both success and error paths.
 */

import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  ANTI_PATTERN_BRIEF_MAX_TOKENS,
  buildAntiPatternBrief,
  type AntiPatternBrief,
  type AntiPatternBriefInput,
  type AntiPatternFailureClass,
  type FailingAssertionSignature,
} from "./anti-pattern-brief.js";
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

export {
  ANTI_PATTERN_BRIEF_MAX_TOKENS,
  buildAntiPatternBrief,
  clampTextToTokens,
  inferAntiPatternFailureClass,
  buildStrategyDiversityDirective,
  type AntiPatternBrief,
  type AntiPatternBriefInput,
  type AntiPatternFailureClass,
  type FailingAssertionSignature,
} from "./anti-pattern-brief.js";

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
  /** Protected paths the candidate illegally modified (X6-C). */
  protectedPathViolations?: string[];
  /** Approximate token cost of the candidate attempt (X6-C ranking). */
  tokenCost?: number;
}

export interface CandidateScore {
  passCount: number;
  totalChecks: number;
  diffLineCount: number;
  lintClean: boolean;
  typecheckClean: boolean;
  /** True when all checks passed. */
  allPassed: boolean;
  /** Count of protected-path violations (0 is best). */
  protectedPathViolations: number;
  /**
   * True when lint + typecheck are clean, protected violations are zero, and
   * the semantic diff penalty is minimal (≤4 churn lines).
   */
  semanticDiffClean: boolean;
  /** Token cost used for tie-breaking (lower is better). */
  tokenCost: number;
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
  /** X6-C: explicit failure class when known (stuck_loop, max_turns, …). */
  failureClass?: AntiPatternFailureClass | string;
  /** Files the task required / expected to touch. */
  requiredFiles?: string[];
  /** Files the primary oscillated on. */
  oscillatedFiles?: string[];
  /** Protected paths the primary illegally mutated. */
  protectedPathViolations?: string[];
  /** Top failing test assertion signatures from Attempt 1. */
  failingAssertions?: FailingAssertionSignature[];
}

export interface CandidateAttemptContext {
  index: number;
  strategy: CandidateStrategy;
  workspaceDir: string;
  worktree: ManagedWorktree;
  /**
   * Compact ≤200-token Anti-Pattern Brief text from the failed primary —
   * never the raw Attempt 1 transcript.
   */
  failureBrief: string;
  /** Structured Anti-Pattern Brief (X6-C). */
  antiPatternBrief: AntiPatternBrief;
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
  /** X6-C: Anti-Pattern Brief fed to candidates (null on easy path). */
  antiPatternBrief: AntiPatternBrief | null;
  /** X6-C: true when all managed worktrees were removed. */
  cleanedWorktrees: boolean;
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
 * Deterministic score (X6-C ranking):
 * full pass + zero protected-path violations + clean semantic diff
 * > partial pass > lower token cost.
 *
 * `allPassed*10000 + passCount*100 + (noProtected?500:-200*n) +
 *  (typecheck?50:0) + (lint?25:0) + (semanticClean?200:0) - diffLines -
 *  tokenCostPenalty`
 */
export function scoreCandidate(
  verification: CandidateVerification,
  unifiedDiff: string,
): CandidateScore {
  const totalChecks = verification.checks.length;
  const passCount = verification.checks.filter((c) => c.passed).length;
  const allPassed = totalChecks > 0 && passCount === totalChecks;
  const diffLineCount = countDiffLinePenalty(
    verification.unifiedDiff ?? unifiedDiff,
  );
  const protectedPathViolations = (
    verification.protectedPathViolations ?? []
  ).filter((path) => path.trim().length > 0).length;
  const tokenCost =
    typeof verification.tokenCost === "number" &&
    Number.isFinite(verification.tokenCost) &&
    verification.tokenCost > 0
      ? Math.floor(verification.tokenCost)
      : 0;
  const semanticDiffClean =
    verification.typecheckClean &&
    verification.lintClean &&
    protectedPathViolations === 0 &&
    diffLineCount <= 4;
  // Soft token penalty so lower cost wins ties / near-ties without
  // outweighing pass-rate or protected-path signals.
  const tokenCostPenalty = Math.min(150, Math.floor(tokenCost / 50));
  const score =
    (allPassed ? 10_000 : 0) +
    passCount * 100 +
    (protectedPathViolations === 0 ? 500 : -200 * protectedPathViolations) +
    (verification.typecheckClean ? 50 : 0) +
    (verification.lintClean ? 25 : 0) +
    (semanticDiffClean ? 200 : 0) -
    diffLineCount -
    tokenCostPenalty;
  return {
    passCount,
    totalChecks,
    diffLineCount,
    lintClean: verification.lintClean,
    typecheckClean: verification.typecheckClean,
    allPassed,
    protectedPathViolations,
    semanticDiffClean,
    tokenCost,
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

/** Map a primary attempt into Anti-Pattern Brief input (X6-C). */
export function primaryAttemptToAntiPatternInput(
  result: PrimaryAttemptResult,
): AntiPatternBriefInput {
  const failedChecks =
    result.verification?.checks
      .filter((check) => !check.passed)
      .map((check) => ({
        name: check.name,
        ...(check.detail ? { detail: check.detail } : {}),
      })) ?? [];
  const input: AntiPatternBriefInput = {
    primaryKind: result.kind,
    modifiedFiles:
      result.changedFiles ?? result.verification?.changedFiles ?? [],
    failedChecks,
  };
  if (result.failureClass !== undefined) {
    input.failureClass = result.failureClass;
  }
  if (result.message !== undefined) {
    input.message = result.message;
  }
  if (result.requiredFiles !== undefined) {
    input.requiredFiles = result.requiredFiles;
  }
  if (result.oscillatedFiles !== undefined) {
    input.oscillatedFiles = result.oscillatedFiles;
  }
  if (result.protectedPathViolations !== undefined) {
    input.protectedPathViolations = result.protectedPathViolations;
  } else if (result.verification?.protectedPathViolations) {
    input.protectedPathViolations = result.verification.protectedPathViolations;
  }
  if (result.failingAssertions !== undefined) {
    input.failingAssertions = result.failingAssertions;
  }
  return input;
}

/**
 * Build the ≤200-token Anti-Pattern Brief for escalated candidates.
 * Prefer this over dumping any Attempt 1 transcript.
 */
export function buildFailureAntiPatternBrief(
  result: PrimaryAttemptResult,
  maxTokens: number = ANTI_PATTERN_BRIEF_MAX_TOKENS,
): AntiPatternBrief {
  return buildAntiPatternBrief(
    primaryAttemptToAntiPatternInput(result),
    maxTokens,
  );
}

/**
 * Compact failure brief string (≤200 tokens) for Candidate 2+.
 * Back-compat wrapper over {@link buildFailureAntiPatternBrief}.
 */
export function buildFailureBrief(result: PrimaryAttemptResult): string {
  return buildFailureAntiPatternBrief(result).text;
}

/**
 * Rank candidates deterministically:
 * higher score (full pass / no protected hits / clean semantic) wins;
 * ties break on fewer protected violations, then lower token cost,
 * then fewer diff lines, then earlier index.
 */
export function pickWinnerIndex(
  candidates: readonly BestOfNCandidateSummary[],
): number {
  if (candidates.length === 0) return -1;
  let best = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    const lead = candidates[best]!;
    if (cur.scoring.score > lead.scoring.score) {
      best = i;
      continue;
    }
    if (cur.scoring.score !== lead.scoring.score) continue;
    if (
      cur.scoring.protectedPathViolations < lead.scoring.protectedPathViolations
    ) {
      best = i;
      continue;
    }
    if (
      cur.scoring.protectedPathViolations !==
      lead.scoring.protectedPathViolations
    ) {
      continue;
    }
    if (cur.scoring.tokenCost < lead.scoring.tokenCost) {
      best = i;
      continue;
    }
    if (cur.scoring.tokenCost !== lead.scoring.tokenCost) continue;
    if (cur.scoring.diffLineCount < lead.scoring.diffLineCount) {
      best = i;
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
    let antiPatternBrief: AntiPatternBrief | null = null;
    let cleanedWorktrees = false;
    let runError: unknown;
    let result: BestOfNRunResult | null = null;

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
        result = {
          escalated: false,
          escalationReason: "none",
          winnerIndex: -1,
          promoted,
          primaryKind,
          candidates: [],
          plannedStrategies: strategies,
          antiPatternBrief: null,
          cleanedWorktrees: false, // filled in finally
        };
      } else {
        // --- Escalation: fan out N distinct candidates ---
        escalated = true;
        antiPatternBrief = buildFailureAntiPatternBrief(primaryResult);
        const failureBrief = antiPatternBrief.text;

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
              antiPatternBrief: antiPatternBrief!,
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

        result = {
          escalated,
          escalationReason,
          winnerIndex,
          promoted,
          primaryKind,
          candidates,
          plannedStrategies: strategies,
          antiPatternBrief,
          cleanedWorktrees: false, // filled in finally
        };
      }
    } catch (err) {
      runError = err;
    } finally {
      let cleaned = true;
      for (const wt of created) {
        try {
          removeManagedWorktree(wt);
        } catch {
          cleaned = false;
        }
        if (existsSync(wt.path)) {
          cleaned = false;
        }
      }
      if (ownManagedRoot) {
        try {
          rmSync(managedRoot, { recursive: true, force: true });
        } catch {
          cleaned = false;
        }
        if (existsSync(managedRoot)) {
          writeCleanupSentinel(managedRoot);
          cleaned = false;
        }
      } else {
        writeCleanupSentinel(managedRoot);
      }
      cleanedWorktrees = cleaned;
      if (result) {
        result.cleanedWorktrees = cleanedWorktrees;
      }
    }

    if (runError) {
      throw runError;
    }
    if (!result) {
      return {
        escalated,
        escalationReason,
        winnerIndex,
        promoted,
        primaryKind,
        candidates,
        plannedStrategies: strategies,
        antiPatternBrief,
        cleanedWorktrees,
      };
    }
    return result;
  }
}

export function createFailureTriggeredBestOfNRunner(): FailureTriggeredBestOfNRunner {
  return new FailureTriggeredBestOfNRunner();
}
