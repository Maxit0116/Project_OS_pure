/**
 * X6-B — Shared `--escalate-on-fail` helpers for coding-task suites
 * (tier3-engineering, hard-engineering, large-repo, …) and multi-lang.
 *
 * Strict N=2 candidate cap + token budget guard. Multi-lang commit-replay
 * reuses the same constants so A/B scorecards stay comparable.
 */

import type { CandidateVerification } from "../services/worktree-orchestrator/best-of-n.js";
import { runFailureEscalationPipeline } from "../services/worktree-orchestrator/escalation-pipeline.js";

import { applyExpectedOverlay } from "./fixtures.js";
import { gradeTask } from "./grader.js";
import type {
  EvalAgentRunner,
  EvalGradeResult,
  EvalRunTelemetry,
  EvalRunTrace,
  EvalTaskDefinition,
} from "./types.js";

/** Hard Best-of-N candidate cap under `--escalate-on-fail`. */
export const ESCALATION_CANDIDATE_CAP = 2 as const;
/** Soft ceiling for failure-brief + candidate tokens. */
export const ESCALATION_TOKEN_BUDGET_CAP = 48_000 as const;

export type EscalationAccounting = {
  escalated: boolean;
  escalationRecovered: boolean;
  escalationsAttempted: number;
  escalationsRecovered: number;
  escalationTokens: number;
  escalationTokenBudgetCap: number;
  candidateCount?: number;
  winnerStrategy?: string | null;
  primaryKind?: string;
};

export function emptyEscalationAccounting(
  opts?: Partial<EscalationAccounting>,
): EscalationAccounting {
  return {
    escalated: false,
    escalationRecovered: false,
    escalationsAttempted: 0,
    escalationsRecovered: 0,
    escalationTokens: 0,
    escalationTokenBudgetCap: ESCALATION_TOKEN_BUDGET_CAP,
    ...opts,
  };
}

/**
 * Deterministic accounting for escalation recovery (unit-test seam).
 * Caps attempted at N=2 and clamps tokens to the budget.
 */
export function accountEscalationRecovery(input: {
  pipelineEscalated: boolean;
  candidateCount: number;
  postVerifyPassed: boolean;
  escalationTokens: number;
  tokenBudgetCap?: number;
}): EscalationAccounting {
  const tokenBudgetCap = input.tokenBudgetCap ?? ESCALATION_TOKEN_BUDGET_CAP;
  const clampedTokens = Math.min(
    Math.max(0, Math.floor(input.escalationTokens)),
    tokenBudgetCap,
  );
  const escalationsAttempted = input.pipelineEscalated
    ? Math.min(
        ESCALATION_CANDIDATE_CAP,
        Math.max(0, Math.floor(input.candidateCount)),
      )
    : 0;
  const escalationRecovered =
    input.pipelineEscalated && input.postVerifyPassed === true;
  return {
    escalated: input.pipelineEscalated,
    escalationRecovered,
    escalationsAttempted,
    escalationsRecovered: escalationRecovered ? 1 : 0,
    escalationTokens: clampedTokens,
    escalationTokenBudgetCap: tokenBudgetCap,
  };
}

export function mergeEscalationIntoTelemetry(
  base: EvalRunTelemetry | undefined,
  escalation: EscalationAccounting,
): EvalRunTelemetry {
  return {
    ...(base ?? {}),
    escalated: escalation.escalated,
    escalationRecovered: escalation.escalationRecovered,
    escalationsAttempted: escalation.escalationsAttempted,
    escalationsRecovered: escalation.escalationsRecovered,
    escalationTokens: escalation.escalationTokens,
  };
}

function tokensFromTrace(trace: EvalRunTrace): number {
  const tel = trace.telemetry;
  if (!tel) return 0;
  if (typeof tel.totalTokens === "number" && Number.isFinite(tel.totalTokens)) {
    return Math.max(0, tel.totalTokens);
  }
  return Math.max(0, (tel.inputTokens ?? 0) + (tel.outputTokens ?? 0));
}

function gradeToCandidateVerification(
  grade: EvalGradeResult,
): CandidateVerification {
  const checks = grade.passed
    ? [{ name: "eval-grade", passed: true as const }]
    : grade.reasons.map((reason, index) => ({
        name: `eval-grade-${index + 1}`,
        passed: false as const,
        detail: reason,
      }));
  return {
    checks: checks.length > 0 ? checks : [{ name: "eval-grade", passed: false }],
    lintClean: grade.passed,
    typecheckClean: grade.passed,
    ...(grade.changedPaths.length > 0
      ? { changedFiles: [...grade.changedPaths] }
      : {}),
  };
}

/**
 * X6-B: when a coding-task grade fails and escalateOnFail is armed, invoke
 * {@link runFailureEscalationPipeline} with N=2 + token budget cap, then
 * re-grade the primary workspace.
 */
export async function escalateCodingTaskOnFail(input: {
  task: EvalTaskDefinition;
  workspaceDir: string;
  runner: EvalAgentRunner;
  primaryGrade: EvalGradeResult;
  primaryTrace: EvalRunTrace;
  signal?: AbortSignal;
  /**
   * Test seam: when true, candidates apply the expected overlay instead of
   * calling the live runner (deterministic offline recovery accounting).
   */
  mockGoldCandidate?: boolean;
}): Promise<{
  escalation: EscalationAccounting;
  grade: EvalGradeResult;
  trace: EvalRunTrace;
}> {
  const tokenBudgetCap = ESCALATION_TOKEN_BUDGET_CAP;
  let escalationTokens = 0;
  const primaryGrade = input.primaryGrade;
  const failureLog = primaryGrade.reasons.join("\n").trim();

  try {
    const result = await runFailureEscalationPipeline({
      repoRoot: input.workspaceDir,
      primary: {
        kind: "verification_failed",
        message: `eval grade failed for ${input.task.id}`,
        failureLog:
          failureLog ||
          `task ${input.task.id} failed primary verification`,
        verification: gradeToCandidateVerification(primaryGrade),
      },
      candidateCount: ESCALATION_CANDIDATE_CAP,
      applyWinner: true,
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      runCandidate: async (ctx) => {
        if (escalationTokens >= tokenBudgetCap) return;
        if (input.mockGoldCandidate) {
          applyExpectedOverlay(
            ctx.workspaceDir,
            input.task.expectedId ?? input.task.id,
          );
          escalationTokens += 100;
          return;
        }
        const escalatedPrompt =
          `${input.task.prompt}\n\n` +
          `Prior attempt failed verification. Root-cause brief:\n` +
          `${ctx.failureBrief.fixPrompt}`;
        const mustNot =
          input.task.grading.mustNotTouchPaths &&
          input.task.grading.mustNotTouchPaths.length > 0
            ? `\n\nDo not modify protected files: ${input.task.grading.mustNotTouchPaths.join(", ")}`
            : "";
        const trace = await input.runner.runTask({
          task: {
            ...input.task,
            prompt: `${escalatedPrompt}${mustNot}`,
          },
          workspaceDir: ctx.workspaceDir,
          ...(input.signal !== undefined ? { signal: input.signal } : {}),
        });
        escalationTokens += tokensFromTrace(trace);
      },
      verify: async (workspaceRoot) => {
        const probeTrace: EvalRunTrace = {
          taskId: input.task.id,
          turns: input.primaryTrace.turns,
          durationMs: 1,
          toolCalls: input.primaryTrace.toolCalls,
          filesWritten: input.primaryTrace.filesWritten,
        };
        const grade = gradeTask({
          task: input.task,
          workspaceDir: workspaceRoot,
          trace: probeTrace,
        });
        return gradeToCandidateVerification(grade);
      },
    });

    escalationTokens += Math.max(0, result.failureBriefTokens ?? 0);

    const postTrace: EvalRunTrace = {
      ...input.primaryTrace,
      notes: [
        input.primaryTrace.notes,
        `escalate-on-fail attempted=${Math.min(ESCALATION_CANDIDATE_CAP, result.candidateCount)}`,
      ]
        .filter(Boolean)
        .join(" | "),
    };
    const postGrade = gradeTask({
      task: input.task,
      workspaceDir: input.workspaceDir,
      trace: postTrace,
    });
    const accounting = accountEscalationRecovery({
      pipelineEscalated: result.escalated,
      candidateCount: result.candidateCount,
      postVerifyPassed: postGrade.passed,
      escalationTokens,
      tokenBudgetCap,
    });
    accounting.candidateCount = result.candidateCount;
    accounting.winnerStrategy = result.winnerStrategy;
    accounting.primaryKind = result.primaryKind;

    const telemetry = mergeEscalationIntoTelemetry(
      postGrade.telemetry ?? input.primaryTrace.telemetry,
      accounting,
    );
    return {
      escalation: accounting,
      grade: {
        ...postGrade,
        telemetry,
      },
      trace: {
        ...postTrace,
        telemetry,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const accounting = accountEscalationRecovery({
      pipelineEscalated: true,
      candidateCount: ESCALATION_CANDIDATE_CAP,
      postVerifyPassed: false,
      escalationTokens,
      tokenBudgetCap,
    });
    const telemetry = mergeEscalationIntoTelemetry(
      input.primaryTrace.telemetry,
      accounting,
    );
    return {
      escalation: accounting,
      grade: {
        ...primaryGrade,
        passed: false,
        reasons: [...primaryGrade.reasons, `escalation error: ${message}`],
        telemetry,
      },
      trace: {
        ...input.primaryTrace,
        telemetry,
        notes: [
          input.primaryTrace.notes,
          `escalate-on-fail error: ${message}`,
        ]
          .filter(Boolean)
          .join(" | "),
      },
    };
  }
}
