/**
 * Milestone X3-D / X6-C — Failure-Triggered Worktree Best-of-N Escalation Pipeline.
 *
 * Cost-aware bridge over Best-of-N worktree primitives:
 *   - Primary green → immediate short-circuit (zero worktrees, zero extra model calls)
 *   - Verification failure / hard dead-end breaker pivot → SemanticDiffCI root-cause
 *     brief + RoleModelRouter / DualEngineRoutingPolicy role+engine assignment for
 *     2–3 orthogonal strategies, then isolated worktree Best-of-N with risk-aware
 *     scoring and guaranteed worktree/branch cleanup.
 *
 * X6-C: Candidate 2+ receives only a ≤200-token Anti-Pattern Brief (modified vs
 * untouched required files, failing assertion signatures, failure class, and an
 * explicit strategy-diversity directive) inside a fresh clean worktree — never
 * the Attempt 1 transcript. Ranking prefers full pass + zero protected-path
 * violations + clean semantic diff over partial pass, then lower token cost.
 *
 * Never logs secrets or API keys.
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  buildCiFixBrief,
  parseCiFailureLog,
  parseSemanticGroupedDiff,
  type CiFixBrief,
  type SemanticGroupedDiff,
  type SemanticRiskFlag,
} from "../harness/semantic-diff-ci.js";
import {
  DualEngineRoutingPolicy,
  RoleModelRouter,
  createDualEngineRoutingPolicy,
  createRoleModelRouter,
  type AgentCognitiveRole,
  type DualEngineId,
  type DualEngineSelection,
  type DualEngineTaskProfile,
  type EngineHealthSnapshot,
  type RoleModelRouteDecision,
  type RoleModelRouterConfigInput,
} from "../harness/role-model-router.js";

import {
  ANTI_PATTERN_BRIEF_MAX_TOKENS,
  buildAntiPatternBrief,
  type AntiPatternBrief,
  type AntiPatternFailureClass,
  type FailingAssertionSignature,
} from "./anti-pattern-brief.js";
import {
  clampCandidateCount,
  defaultCandidateStrategies,
  scoreCandidate,
  type CandidateScore,
  type CandidateStrategy,
  type CandidateVerification,
  type PrimaryOutcomeKind,
} from "./best-of-n.js";
import {
  applyWorktreeChangesToTarget,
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
  type AntiPatternBrief,
  type AntiPatternFailureClass,
  type FailingAssertionSignature,
} from "./anti-pattern-brief.js";

/** Cognitive roles assigned on every escalated candidate. */
export const ESCALATION_ROLES = [
  "root_cause_diagnoser",
  "executor",
  "verifier",
] as const satisfies readonly AgentCognitiveRole[];

export type EscalationRole = (typeof ESCALATION_ROLES)[number];

/** Primary outcomes that the escalation pipeline understands. */
export type EscalationPrimaryKind =
  | "success"
  | "verification_failed"
  | "dead_end_breaker"
  | "stall"
  | "rollback_dead_end"
  | "error";

export interface PrimaryEscalationOutcome {
  kind: EscalationPrimaryKind;
  /** Raw CI / verifier / compiler log from the failed primary (when available). */
  failureLog?: string;
  /** Optional unified diff produced by the primary attempt. */
  primaryDiff?: string;
  message?: string;
  verification?: CandidateVerification;
  changedFiles?: string[];
  /** Dead-end breaker counters (used with DualEngineRoutingPolicy). */
  consecutiveDeadEnds?: number;
  rollbackCount?: number;
  currentEngine?: DualEngineId;
  /** X6-C: explicit failure class when known. */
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

export interface RootCauseFailureBrief {
  title: string;
  summary: string;
  /** Compact fix prompt for candidate agents (never a raw trajectory dump). */
  fixPrompt: string;
  /**
   * Deterministic ≤200-token Anti-Pattern Brief text fed to candidates
   * (X6-C). Never contains the Attempt 1 transcript.
   */
  text: string;
  sourcesDetected: string[];
  focusPaths: string[];
  riskFlags: SemanticRiskFlag[];
  /** Token estimate of {@link text} (always ≤ {@link ANTI_PATTERN_BRIEF_MAX_TOKENS}). */
  tokenEstimate: number;
  ciBrief: CiFixBrief;
  semanticDiff?: SemanticGroupedDiff;
  /** Structured Anti-Pattern Brief (X6-C). */
  antiPattern: AntiPatternBrief;
}

export interface EscalationRoleAssignment {
  role: EscalationRole;
  decision: RoleModelRouteDecision;
}

export interface PlannedEscalationStrategy {
  strategy: CandidateStrategy;
  roles: EscalationRoleAssignment[];
  engine: DualEngineSelection;
  /** Optional failover brief when pivoting engines after a dead-end. */
  failoverBrief?: string;
}

export interface EscalationCandidateContext {
  index: number;
  strategy: CandidateStrategy;
  workspaceDir: string;
  worktree: ManagedWorktree;
  failureBrief: RootCauseFailureBrief;
  /** Convenience alias for failureBrief.antiPattern (X6-C). */
  antiPatternBrief: AntiPatternBrief;
  roles: EscalationRoleAssignment[];
  engine: DualEngineSelection;
  signal?: AbortSignal;
}

export interface EscalationCandidateScore extends CandidateScore {
  riskFlags: SemanticRiskFlag[];
  riskPenalty: number;
  passRate: number;
  /** Final ranking score (higher is better). */
  escalationScore: number;
}

export interface EscalationCandidateSummary {
  index: number;
  strategy: CandidateStrategy;
  scoring: EscalationCandidateScore;
  durationMs: number;
  patch: string;
  changedFiles: string[];
  roles: EscalationRoleAssignment[];
  engine: DualEngineSelection;
}

export interface FailureEscalationPipelineResult {
  escalated: boolean;
  candidateCount: number;
  winnerStrategy: string | null;
  rolesUsed: EscalationRole[];
  failureBriefTokens: number;
  cleanedWorktrees: boolean;
  primaryKind: EscalationPrimaryKind;
  promoted: boolean;
  winnerIndex: number;
  candidates: EscalationCandidateSummary[];
  plannedStrategies: PlannedEscalationStrategy[];
  failureBrief: RootCauseFailureBrief | null;
  shortCircuited: boolean;
}

export interface FailureEscalationPipelineInput {
  repoRoot: string;
  /** Already-evaluated primary outcome — inspected before any worktree work. */
  primary: PrimaryEscalationOutcome;
  /** Candidate count when escalated. Default 2, clamped to 2–3. */
  candidateCount?: number;
  strategies?: CandidateStrategy[];
  worktreeRoot?: string;
  baseRef?: string;
  signal?: AbortSignal;
  /** When false, score/select but do not copy the winner into repoRoot. */
  applyWinner?: boolean;
  roleRouter?: RoleModelRouter | RoleModelRouterConfigInput;
  enginePolicy?: DualEngineRoutingPolicy;
  availableEngines?: readonly EngineHealthSnapshot[];
  taskProfile?: DualEngineTaskProfile;
  runCandidate: (ctx: EscalationCandidateContext) => Promise<void>;
  verify: (workspaceRoot: string) => Promise<CandidateVerification>;
}

const RISK_PENALTIES: Readonly<Record<SemanticRiskFlag, number>> = {
  "public-api-break": 40,
  "deleted-test": 50,
  "deleted-file": 20,
  "large-hunk": 15,
  "new-dependency": 10,
  "ci-config-change": 10,
  "schema-change": 25,
};

const DEFAULT_ENGINES: readonly EngineHealthSnapshot[] = [
  { id: "native-loop", available: true, health: 1 },
];

/** True when the primary outcome warrants Best-of-N fan-out. */
export function shouldEscalateFailure(primary: PrimaryEscalationOutcome): boolean {
  return primary.kind !== "success";
}

function resolveRouter(
  input: RoleModelRouter | RoleModelRouterConfigInput | undefined,
): RoleModelRouter {
  if (input instanceof RoleModelRouter) return input;
  return createRoleModelRouter(input);
}

function resolveEnginePolicy(
  policy: DualEngineRoutingPolicy | undefined,
): DualEngineRoutingPolicy {
  return policy ?? createDualEngineRoutingPolicy();
}

function extractAssertionSignaturesFromLog(
  failureLog: string,
): FailingAssertionSignature[] {
  const out: FailingAssertionSignature[] = [];
  for (const raw of failureLog.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const assertion = line.match(
      /(?:AssertionError|Expected|expected)[:\s]+(.{1,160})/iu,
    );
    if (assertion?.[1]) {
      out.push({ signature: assertion[1].trim() });
      continue;
    }
    const fail = line.match(/^(?:FAIL|✕|×)\s+(.{1,160})$/u);
    if (fail?.[1]) {
      out.push({ signature: fail[1].trim() });
    }
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Parse primary failure output into a structured root-cause brief.
 *
 * X6-C: {@link RootCauseFailureBrief.text} is the ≤200-token Anti-Pattern
 * Brief fed to candidates (never the Attempt 1 transcript / bloated CI dump).
 * SemanticDiffCI artifacts remain available via ciBrief / fixPrompt / risks.
 */
export function buildRootCauseFailureBrief(
  primary: PrimaryEscalationOutcome,
): RootCauseFailureBrief {
  const failureLog =
    primary.failureLog?.trim() ||
    [
      primary.message ? `Primary message: ${primary.message}` : "",
      primary.verification
        ? primary.verification.checks
            .filter((check) => !check.passed)
            .map(
              (check) =>
                `FAIL ${check.name}${check.detail ? `: ${check.detail}` : ""}`,
            )
            .join("\n")
        : "",
      primary.kind === "dead_end_breaker"
        ? "Hard dead-end breaker pivot triggered."
        : "",
    ]
      .filter(Boolean)
      .join("\n") ||
    `Primary attempt failed with kind=${primary.kind}`;

  const semanticDiff = primary.primaryDiff?.trim()
    ? parseSemanticGroupedDiff(primary.primaryDiff)
    : undefined;

  const ciBrief = buildCiFixBrief(failureLog, {
    maxPromptChars: 2800,
    ...(semanticDiff ? { diff: semanticDiff } : {}),
    jobName: `escalation:${primary.kind}`,
  });

  const parsed = parseCiFailureLog(failureLog);
  const riskFlags = semanticDiff?.allRiskFlags ?? [];

  const failedChecks =
    primary.verification?.checks
      .filter((check) => !check.passed)
      .map((check) => ({
        name: check.name,
        ...(check.detail ? { detail: check.detail } : {}),
      })) ?? [];

  const focusAsRequired =
    primary.requiredFiles && primary.requiredFiles.length > 0
      ? primary.requiredFiles
      : ciBrief.suggestedFocusPaths;

  const antiPattern = buildAntiPatternBrief(
    {
      primaryKind: primary.kind,
      ...(primary.failureClass !== undefined
        ? { failureClass: primary.failureClass }
        : {}),
      ...(primary.message !== undefined ? { message: primary.message } : {}),
      modifiedFiles:
        primary.changedFiles ?? primary.verification?.changedFiles ?? [],
      requiredFiles: focusAsRequired,
      ...(primary.oscillatedFiles !== undefined
        ? { oscillatedFiles: primary.oscillatedFiles }
        : {}),
      protectedPathViolations:
        primary.protectedPathViolations ??
        primary.verification?.protectedPathViolations ??
        [],
      failingAssertions:
        primary.failingAssertions && primary.failingAssertions.length > 0
          ? primary.failingAssertions
          : extractAssertionSignaturesFromLog(failureLog),
      failedChecks,
    },
    ANTI_PATTERN_BRIEF_MAX_TOKENS,
  );

  const brief: RootCauseFailureBrief = {
    title: ciBrief.title,
    summary: ciBrief.summary,
    fixPrompt: ciBrief.fixPrompt,
    // Candidates see only the Anti-Pattern Brief text (≤200 tokens).
    text: antiPattern.text,
    sourcesDetected: [
      ...new Set([
        ...ciBrief.sourcesDetected,
        ...parsed.sourcesDetected,
      ]),
    ],
    focusPaths: [...ciBrief.suggestedFocusPaths],
    riskFlags: [...riskFlags],
    tokenEstimate: antiPattern.tokenEstimate,
    ciBrief,
    antiPattern,
  };
  if (semanticDiff) {
    brief.semanticDiff = semanticDiff;
  }
  return brief;
}

function resolveStrategies(
  count: number,
  provided: CandidateStrategy[] | undefined,
): CandidateStrategy[] {
  if (provided && provided.length > 0) {
    return provided.slice(0, count).map((strategy, index) => ({
      id: strategy.id || `strategy-${index + 1}`,
      seed: strategy.seed,
      label: strategy.label || strategy.id || `Strategy ${index + 1}`,
    }));
  }
  return defaultCandidateStrategies(count);
}

/**
 * Assign distinct cognitive roles + engine routing for each orthogonal strategy.
 */
export function planOrthogonalCandidateStrategies(input: {
  count: number;
  strategies?: CandidateStrategy[];
  primary: PrimaryEscalationOutcome;
  roleRouter?: RoleModelRouter | RoleModelRouterConfigInput;
  enginePolicy?: DualEngineRoutingPolicy;
  availableEngines?: readonly EngineHealthSnapshot[];
  taskProfile?: DualEngineTaskProfile;
}): PlannedEscalationStrategy[] {
  const count = clampCandidateCount(input.count);
  const strategies = resolveStrategies(count, input.strategies);
  const router = resolveRouter(input.roleRouter);
  const policy = resolveEnginePolicy(input.enginePolicy);
  const engines = input.availableEngines ?? DEFAULT_ENGINES;
  const baseProfile: DualEngineTaskProfile = {
    ...(input.taskProfile ?? {}),
  };

  const roles: EscalationRoleAssignment[] = ESCALATION_ROLES.map((role) => ({
    role,
    decision: router.route(role),
  }));

  const primaryEngine =
    input.primary.currentEngine ??
    policy.selectEngine(baseProfile, engines).engine;

  const failover =
    input.primary.kind === "dead_end_breaker" ||
    input.primary.kind === "rollback_dead_end" ||
    (input.primary.consecutiveDeadEnds ?? 0) >= 2
      ? policy.decideFailover({
          currentEngine: primaryEngine,
          consecutiveDeadEnds: input.primary.consecutiveDeadEnds ?? 2,
          rollbackCount: input.primary.rollbackCount ?? 0,
          availableEngines: engines,
        })
      : null;

  return strategies.map((strategy, index) => {
    const preferredEngine =
      index === 0 && failover?.shouldFailover
        ? failover.nextEngine
        : baseProfile.preferredEngine;
    const profile: DualEngineTaskProfile = {
      ...baseProfile,
      // Nudge orthogonal file scope across candidates for distinct routing.
      estimatedFileCount: (baseProfile.estimatedFileCount ?? 1) + index,
      ...(preferredEngine !== undefined ? { preferredEngine } : {}),
    };
    const engine = policy.selectEngine(profile, engines);
    const planned: PlannedEscalationStrategy = {
      strategy,
      roles: roles.map((entry) => ({
        role: entry.role,
        decision: { ...entry.decision },
      })),
      engine,
    };
    if (failover?.shouldFailover && index === 0) {
      planned.failoverBrief = failover.handoffBrief;
    }
    return planned;
  });
}

/**
 * Risk-aware score (X6-C):
 * full pass + zero protected-path violations + clean semantic diff
 * > partial pass > lower token cost.
 */
export function scoreEscalationCandidate(
  verification: CandidateVerification,
  unifiedDiff: string,
): EscalationCandidateScore {
  const base = scoreCandidate(verification, unifiedDiff);
  const grouped = parseSemanticGroupedDiff(
    verification.unifiedDiff ?? unifiedDiff,
  );
  const riskFlags = [...grouped.allRiskFlags];
  let riskPenalty = 0;
  for (const flag of riskFlags) {
    riskPenalty += RISK_PENALTIES[flag] ?? 5;
  }
  const passRate =
    base.totalChecks === 0 ? 0 : base.passCount / base.totalChecks;
  const cleanSemanticBonus =
    base.semanticDiffClean && riskPenalty === 0 ? 150 : 0;
  // Prefer high pass rate, no protected hits, clean semantic, low risk,
  // minimal diffs, then lower token cost (already in base.score).
  const escalationScore =
    base.score +
    Math.round(passRate * 40) -
    riskPenalty +
    cleanSemanticBonus;
  return {
    ...base,
    riskFlags,
    riskPenalty,
    passRate,
    escalationScore,
  };
}

/**
 * Rank escalated candidates deterministically (X6-C):
 * higher escalationScore wins; ties break on fewer protected violations,
 * lower risk, lower token cost, fewer diff lines, then earlier index.
 */
export function pickEscalationWinnerIndex(
  candidates: readonly EscalationCandidateSummary[],
): number {
  if (candidates.length === 0) return -1;
  let best = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    const lead = candidates[best]!;
    if (cur.scoring.escalationScore > lead.scoring.escalationScore) {
      best = i;
      continue;
    }
    if (cur.scoring.escalationScore !== lead.scoring.escalationScore) continue;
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
    if (cur.scoring.riskPenalty < lead.scoring.riskPenalty) {
      best = i;
      continue;
    }
    if (cur.scoring.riskPenalty !== lead.scoring.riskPenalty) continue;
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

function pickWinnerIndex(
  candidates: readonly EscalationCandidateSummary[],
): number {
  return pickEscalationWinnerIndex(candidates);
}

/** Map pipeline kinds onto Best-of-N primary kinds for telemetry compatibility. */
export function mapEscalationKindToPrimaryOutcome(
  kind: EscalationPrimaryKind,
): PrimaryOutcomeKind {
  switch (kind) {
    case "success":
      return "success";
    case "stall":
      return "stall";
    case "verification_failed":
      return "verification_failed";
    case "dead_end_breaker":
    case "rollback_dead_end":
      return "rollback_dead_end";
    case "error":
      return "error";
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

/**
 * Failure-triggered escalation pipeline.
 *
 * Easy path: primary already passed → return immediately (no worktrees / model fan-out).
 * Hard path: SemanticDiffCI brief + role/engine plan → isolated Best-of-N → promote winner.
 */
export async function runFailureEscalationPipeline(
  input: FailureEscalationPipelineInput,
): Promise<FailureEscalationPipelineResult> {
  const primary = input.primary;

  // --- Cost-aware short-circuit: zero worktrees, zero extra model calls ---
  if (!shouldEscalateFailure(primary)) {
    return {
      escalated: false,
      candidateCount: 0,
      winnerStrategy: null,
      rolesUsed: [],
      failureBriefTokens: 0,
      cleanedWorktrees: true,
      primaryKind: primary.kind,
      promoted: true,
      winnerIndex: -1,
      candidates: [],
      plannedStrategies: [],
      failureBrief: null,
      shortCircuited: true,
    };
  }

  const candidateCount = clampCandidateCount(input.candidateCount);
  const plannedStrategies = planOrthogonalCandidateStrategies({
    count: candidateCount,
    ...(input.strategies ? { strategies: input.strategies } : {}),
    primary,
    ...(input.roleRouter ? { roleRouter: input.roleRouter } : {}),
    ...(input.enginePolicy ? { enginePolicy: input.enginePolicy } : {}),
    ...(input.availableEngines
      ? { availableEngines: input.availableEngines }
      : {}),
    ...(input.taskProfile ? { taskProfile: input.taskProfile } : {}),
  });
  const failureBrief = buildRootCauseFailureBrief(primary);
  const rolesUsed: EscalationRole[] = [...ESCALATION_ROLES];
  const applyWinner = input.applyWinner !== false;

  const repoRoot = resolve(input.repoRoot);
  const managedRoot =
    input.worktreeRoot ??
    mkdtempSync(join(tmpdir(), `pos-wo-esc-${newId("run")}-`));
  const ownManagedRoot = !input.worktreeRoot;
  const created: ManagedWorktree[] = [];
  const candidateWorktrees = new Map<number, ManagedWorktree>();
  const candidates: EscalationCandidateSummary[] = [];
  let promoted = false;
  let winnerIndex = -1;
  let cleanedWorktrees = false;
  let runError: unknown;

  try {
    if (input.signal?.aborted) {
      throw new WorktreeOrchestratorError(
        "aborted",
        "Escalation pipeline aborted before candidates",
      );
    }

    const runOne = async (
      index: number,
      planned: PlannedEscalationStrategy,
    ): Promise<EscalationCandidateSummary> => {
      if (input.signal?.aborted) {
        throw new WorktreeOrchestratorError(
          "aborted",
          "Escalation pipeline aborted",
        );
      }
      const wt = createManagedWorktree(repoRoot, {
        id: `esc_${index}_${planned.strategy.id}`.replace(
          /[^a-zA-Z0-9._-]/gu,
          "_",
        ),
        parentDir: managedRoot,
        branchPrefix: "projectos/wo-esc",
        ...(input.baseRef ? { baseRef: input.baseRef } : {}),
      });
      created.push(wt);
      candidateWorktrees.set(index, wt);
      const started = Date.now();
      try {
        const ctx: EscalationCandidateContext = {
          index,
          strategy: planned.strategy,
          workspaceDir: wt.path,
          worktree: wt,
          failureBrief,
          antiPatternBrief: failureBrief.antiPattern,
          roles: planned.roles,
          engine: planned.engine,
          ...(input.signal ? { signal: input.signal } : {}),
        };
        await input.runCandidate(ctx);
      } catch {
        // Still verify / score whatever landed in the worktree.
      }
      const verification = await input.verify(wt.path);
      const patch = exportWorktreePatch(wt.path);
      const changes = listGitChanges(wt.path);
      const changedFiles =
        verification.changedFiles ??
        [...changes.modified, ...changes.deleted];
      const scoring = scoreEscalationCandidate(verification, patch);
      return {
        index,
        strategy: planned.strategy,
        scoring,
        durationMs: Math.max(1, Date.now() - started),
        patch,
        changedFiles,
        roles: planned.roles,
        engine: planned.engine,
      };
    };

    const settled = await Promise.allSettled(
      plannedStrategies.map((planned, index) => runOne(index, planned)),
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
  }

  if (runError) {
    throw runError;
  }

  return {
    escalated: true,
    candidateCount: candidates.length,
    winnerStrategy:
      winnerIndex >= 0 ? candidates[winnerIndex]!.strategy.id : null,
    rolesUsed,
    failureBriefTokens: failureBrief.tokenEstimate,
    cleanedWorktrees,
    primaryKind: primary.kind,
    promoted,
    winnerIndex,
    candidates,
    plannedStrategies,
    failureBrief,
    shortCircuited: false,
  };
}

/** Convenience constructor mirroring other worktree-orchestrator factories. */
export function createFailureEscalationPipelineRunner(): {
  run: typeof runFailureEscalationPipeline;
} {
  return { run: runFailureEscalationPipeline };
}

export {
  DualEngineRoutingPolicy,
  RoleModelRouter,
  clampCandidateCount,
  defaultCandidateStrategies,
};
