import { classifySuiteTrajectories, classifyTrajectory } from "./classifier.js";
import { escalateCodingTaskOnFail } from "./escalate-on-fail.js";
import {
  applyExpectedOverlay,
  materializeFixture,
} from "./fixtures.js";
import { gradeTask } from "./grader.js";
import {
  detectProviderQuotaError,
  PROVIDER_QUOTA_TAXONOMY,
} from "./provider-quota.js";
import { buildReport, compareReports } from "./report.js";
import type {
  EvalAgentRunner,
  EvalCategory,
  EvalGradeResult,
  EvalReport,
  EvalRunTrace,
  EvalTaskContext,
  EvalTaskDefinition,
  EvalToolCallTrace,
  RegressionGateThresholds,
  ReportComparison,
} from "./types.js";

export { compareReports } from "./report.js";
export {
  ESCALATION_CANDIDATE_CAP,
  ESCALATION_TOKEN_BUDGET_CAP,
  accountEscalationRecovery,
  escalateCodingTaskOnFail,
} from "./escalate-on-fail.js";

function fixtureIdOf(task: EvalTaskDefinition): string {
  return task.fixtureId ?? task.id;
}

function expectedIdOf(task: EvalTaskDefinition): string {
  return task.expectedId ?? task.id;
}

/**
 * Fast deterministic runner for CI self-tests of the eval harness.
 * Applies the task's `expected/` overlay and records a realistic tool trajectory.
 */
export function createMockReferenceRunner(options?: {
  id?: string;
  /** When true, skip applying expected files (forces grade failures). */
  sabotage?: boolean;
  /** Inject consecutive tool failures for taxonomy tests. */
  injectToolErrorLoop?: boolean;
  /** Force a timeout flag. */
  forceTimeout?: boolean;
  /** Extra durationMs added to the trace. */
  durationBiasMs?: number;
}): EvalAgentRunner {
  const id = options?.id ?? "mock-reference";
  return {
    id,
    async runTask(ctx: EvalTaskContext): Promise<EvalRunTrace> {
      const started = Date.now();
      if (options?.forceTimeout) {
        return {
          taskId: ctx.task.id,
          turns: 1,
          durationMs: Date.now() - started + (options.durationBiasMs ?? 0),
          toolCalls: [],
          filesWritten: [],
          timedOut: true,
          error: "forced timeout",
        };
      }

      const toolCalls: EvalToolCallTrace[] = [];
      if (options?.injectToolErrorLoop) {
        toolCalls.push(
          { name: "read_file", ok: false, error: "ENOENT" },
          { name: "read_file", ok: false, error: "ENOENT" },
          { name: "read_file", ok: false, error: "ENOENT" },
        );
      }

      // Tool-use tasks expect structured extraction tools in the trajectory.
      if (ctx.task.category === "tool_use") {
        toolCalls.push(
          { name: "read_file", ok: true, path: "input.json" },
          { name: "write_file", ok: true, path: "output.json" },
        );
      } else {
        toolCalls.push({ name: "read_file", ok: true });
      }

      let filesWritten: string[] = [];
      if (!options?.sabotage) {
        filesWritten = applyExpectedOverlay(ctx.workspaceDir, expectedIdOf(ctx.task));
        for (const path of filesWritten) {
          toolCalls.push({ name: "write_file", ok: true, path });
        }
      } else {
        toolCalls.push({ name: "write_file", ok: true, path: "broken.txt" });
        filesWritten = ["broken.txt"];
      }

      // Multi-turn: primary prompt + follow-ups.
      const turns = 1 + (ctx.task.followUps?.length ?? 0);

      // Honor requiredTools that mock may need to claim.
      for (const required of ctx.task.grading.requiredTools ?? []) {
        if (!toolCalls.some((c) => c.name === required)) {
          toolCalls.push({ name: required, ok: true });
        }
      }

      return {
        taskId: ctx.task.id,
        turns,
        durationMs: Math.max(1, Date.now() - started + (options?.durationBiasMs ?? 0)),
        toolCalls,
        filesWritten,
        notes: options?.sabotage ? "sabotaged mock run" : "mock-reference applied expected overlay",
      };
    },
  };
}

export interface RunSuiteResult {
  report: EvalReport;
  grades: readonly EvalGradeResult[];
  traces: readonly EvalRunTrace[];
  /** X10-D: true when remaining tasks were aborted after a quota/auth error. */
  abortedDueToQuota?: boolean;
}

function isQuotaFailure(grade: EvalGradeResult, trace: EvalRunTrace): boolean {
  if (grade.invalidDueToQuota) return true;
  if (grade.failureTaxonomy === PROVIDER_QUOTA_TAXONOMY) return true;
  if (grade.trajectoryClassification?.primary === PROVIDER_QUOTA_TAXONOMY) {
    return true;
  }
  return detectProviderQuotaError({
    error: trace.error ?? null,
    notes: trace.notes ?? null,
    stopReason: trace.stopReason ?? null,
    reasons: grade.reasons,
  }).matched;
}

function quotaSkippedTrace(
  taskId: string,
  triggerTaskId: string,
): EvalRunTrace {
  return {
    taskId,
    turns: 0,
    durationMs: 0,
    toolCalls: [],
    filesWritten: [],
    stopReason: "aborted",
    error: `Suite aborted after provider_quota_error on ${triggerTaskId} (fail-fast)`,
    notes: "invalid_due_to_quota — remaining tasks skipped to avoid burning retries",
  };
}

function quotaSkippedGrade(
  task: EvalTaskDefinition,
  triggerTaskId: string,
): EvalGradeResult {
  const reason = `Suite aborted after provider_quota_error on ${triggerTaskId} (fail-fast)`;
  const classification = classifyTrajectory({
    task,
    trace: quotaSkippedTrace(task.id, triggerTaskId),
    grade: {
      passed: false,
      failureTaxonomy: PROVIDER_QUOTA_TAXONOMY,
      reasons: [reason],
    },
  });
  return {
    taskId: task.id,
    category: task.category as EvalCategory,
    passed: false,
    failureTaxonomy: PROVIDER_QUOTA_TAXONOMY,
    reasons: [reason, "invalid_due_to_quota"],
    turns: 0,
    durationMs: 0,
    changedPaths: [],
    stopReason: "aborted",
    invalidDueToQuota: true,
    trajectoryClassification: classification,
  };
}

/**
 * Run every task with the given agent runner in isolated temp workspaces.
 * Optional `concurrency` enables bounded parallel task execution (live LLM).
 *
 * X10-D: on the first `provider_quota_error` (HTTP 402 / Insufficient Balance /
 * HTTP 401 / fatal quota), abort remaining tasks immediately (fail-fast) so
 * retries are not burned and capability reports stay unpolluted.
 */
export async function runEvalSuite(input: {
  runner: EvalAgentRunner;
  tasks: readonly EvalTaskDefinition[];
  signal?: AbortSignal;
  /** Max tasks in flight (default 1 = sequential). */
  concurrency?: number;
  /**
   * X6-B / X4-B: after a coding task fails grading, invoke failure-escalation
   * with N=2 + token budget. Default OFF so Pass@1 A/B stays apples-to-apples.
   */
  escalateOnFail?: boolean;
  /**
   * Test seam for offline gold recovery without a live model.
   * Only used when escalateOnFail is armed.
   */
  mockGoldEscalation?: boolean;
  /**
   * X10-D: abort remaining tasks after the first provider quota / auth error.
   * Default ON — set false only for deliberate soak of quota-error surfaces.
   */
  failFastOnProviderQuota?: boolean;
}): Promise<RunSuiteResult> {
  const escalateOnFail = input.escalateOnFail === true;
  const failFastOnProviderQuota = input.failFastOnProviderQuota !== false;
  // Escalation fans out worktrees per task — keep concurrency modest when armed.
  const concurrency = escalateOnFail
    ? 1
    : Math.max(1, Math.min(input.concurrency ?? 1, 16));
  const grades: EvalGradeResult[] = new Array(input.tasks.length);
  const traces: EvalRunTrace[] = new Array(input.tasks.length);

  const suiteAbort = new AbortController();
  const onParentAbort = (): void => {
    suiteAbort.abort(input.signal?.reason ?? "parent aborted");
  };
  if (input.signal) {
    if (input.signal.aborted) {
      suiteAbort.abort(input.signal.reason ?? "parent aborted");
    } else {
      input.signal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  let abortedDueToQuota = false;
  let quotaTriggerTaskId: string | null = null;

  const combinedSignal = suiteAbort.signal;

  const enrichGrade = (
    task: EvalTaskDefinition,
    grade: EvalGradeResult,
    trace: EvalRunTrace,
  ): EvalGradeResult => {
    const trajectoryClassification = classifyTrajectory({
      task,
      trace,
      grade,
    });
    const failureTaxonomy = grade.passed
      ? null
      : (trajectoryClassification?.primary ?? grade.failureTaxonomy);
    const invalidDueToQuota =
      failureTaxonomy === PROVIDER_QUOTA_TAXONOMY ||
      grade.invalidDueToQuota === true;
    return {
      ...grade,
      trajectoryClassification,
      failureTaxonomy,
      ...(invalidDueToQuota ? { invalidDueToQuota: true } : {}),
    };
  };

  const runOne = async (task: EvalTaskDefinition, index: number): Promise<void> => {
    if (abortedDueToQuota || combinedSignal.aborted) {
      return;
    }
    const { workspaceDir, dispose } = materializeFixture(fixtureIdOf(task));
    try {
      if (abortedDueToQuota || combinedSignal.aborted) {
        return;
      }
      const timeoutMs = task.timeoutMs ?? 60_000;
      let trace = await runWithTimeout({
        taskId: task.id,
        timeoutMs,
        parentSignal: combinedSignal,
        run: (signal) =>
          input.runner.runTask({
            task,
            workspaceDir,
            signal,
          }),
      });
      if (abortedDueToQuota) {
        return;
      }
      let grade = gradeTask({ task, workspaceDir, trace });
      // Never escalate on provider quota — burning retries cannot recover balance.
      const quotaHit = isQuotaFailure(grade, trace);
      if (!grade.passed && escalateOnFail && !quotaHit) {
        const escalated = await escalateCodingTaskOnFail({
          task,
          workspaceDir,
          runner: input.runner,
          primaryGrade: grade,
          primaryTrace: trace,
          signal: combinedSignal,
          ...(input.mockGoldEscalation === true
            ? { mockGoldCandidate: true }
            : {}),
        });
        grade = escalated.grade;
        trace = escalated.trace;
      }
      traces[index] = trace;
      const enriched = enrichGrade(task, grade, trace);
      grades[index] = enriched;

      if (
        failFastOnProviderQuota &&
        !abortedDueToQuota &&
        isQuotaFailure(enriched, trace)
      ) {
        abortedDueToQuota = true;
        quotaTriggerTaskId = task.id;
        suiteAbort.abort(
          `provider_quota_error on ${task.id} — suite fail-fast`,
        );
      }
    } finally {
      dispose();
    }
  };

  try {
    if (concurrency <= 1) {
      for (let i = 0; i < input.tasks.length; i += 1) {
        if (abortedDueToQuota) break;
        await runOne(input.tasks[i]!, i);
      }
    } else {
      let next = 0;
      const workers = Array.from(
        { length: Math.min(concurrency, input.tasks.length) },
        async () => {
          while (true) {
            if (abortedDueToQuota || combinedSignal.aborted) return;
            const index = next;
            next += 1;
            if (index >= input.tasks.length) return;
            await runOne(input.tasks[index]!, index);
          }
        },
      );
      await Promise.all(workers);
    }
  } finally {
    input.signal?.removeEventListener("abort", onParentAbort);
  }

  // Fill any slots left empty by fail-fast abort with explicit quota skips.
  if (abortedDueToQuota && quotaTriggerTaskId) {
    for (let i = 0; i < input.tasks.length; i += 1) {
      if (grades[i] !== undefined && traces[i] !== undefined) continue;
      const task = input.tasks[i]!;
      traces[i] = quotaSkippedTrace(task.id, quotaTriggerTaskId);
      grades[i] = quotaSkippedGrade(task, quotaTriggerTaskId);
    }
  }

  const { distribution } = classifySuiteTrajectories({
    tasks: input.tasks,
    traces,
    grades,
  });

  const report = buildReport({
    runnerId: input.runner.id,
    tasks: input.tasks,
    grades,
    failureDistribution: distribution,
    abortedDueToQuota,
  });
  return {
    report,
    grades,
    traces,
    ...(abortedDueToQuota ? { abortedDueToQuota: true } : {}),
  };
}

const TIMEOUT_ABORT_GRACE_MS = 5_000;

function emptyTimeoutTrace(taskId: string, timeoutMs: number): EvalRunTrace {
  return {
    taskId,
    turns: 0,
    durationMs: timeoutMs,
    toolCalls: [],
    filesWritten: [],
    timedOut: true,
    stopReason: "wall_clock",
    error: `Exceeded task timeout (${timeoutMs} ms)`,
  };
}

/**
 * Run a task with a hard wall-clock timeout.
 *
 * On timeout: abort the shared AbortSignal (propagates into AgentToolLoop /
 * tool executions), wait briefly for a partial trajectory, and always return
 * whatever was collected so AG-14 can diagnose hangs.
 */
export async function runWithTimeout(input: {
  taskId: string;
  timeoutMs: number;
  parentSignal?: AbortSignal;
  run: (signal: AbortSignal) => Promise<EvalRunTrace>;
  /** Test seam: override abort settle grace (default 5s). */
  abortGraceMs?: number;
}): Promise<EvalRunTrace> {
  const { taskId, timeoutMs } = input;
  const abortGraceMs = input.abortGraceMs ?? TIMEOUT_ABORT_GRACE_MS;
  const controller = new AbortController();
  const onParentAbort = (): void => {
    controller.abort(input.parentSignal?.reason ?? "parent aborted");
  };
  if (input.parentSignal) {
    if (input.parentSignal.aborted) {
      controller.abort(input.parentSignal.reason ?? "parent aborted");
    } else {
      input.parentSignal.addEventListener("abort", onParentAbort, {
        once: true,
      });
    }
  }

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const runPromise = input.run(controller.signal);

  try {
    const result = await new Promise<
      | { kind: "ok"; trace: EvalRunTrace }
      | { kind: "timeout" }
      | { kind: "throw"; error: unknown }
    >((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort(`Exceeded task timeout (${timeoutMs} ms)`);
        resolve({ kind: "timeout" });
      }, timeoutMs);
      runPromise.then(
        (trace) => {
          if (timer) clearTimeout(timer);
          resolve({ kind: "ok", trace });
        },
        (error: unknown) => {
          if (timer) clearTimeout(timer);
          resolve({ kind: "throw", error });
        },
      );
    });

    if (result.kind === "ok") {
      if (!timedOut) return result.trace;
      return {
        ...result.trace,
        timedOut: true,
        stopReason: result.trace.stopReason ?? "wall_clock",
        error:
          result.trace.error ??
          `Exceeded task timeout (${timeoutMs} ms)`,
        durationMs: Math.max(result.trace.durationMs, timeoutMs),
      };
    }

    if (result.kind === "throw" && !timedOut) {
      throw result.error;
    }

    // Timeout path: wait for the aborted run to settle so we keep its
    // partial toolCalls / filesWritten / telemetry instead of dropping them.
    const partial = await Promise.race([
      runPromise.then(
        (trace) => trace,
        () => null,
      ),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), abortGraceMs);
      }),
    ]);

    if (partial) {
      return {
        ...partial,
        timedOut: true,
        stopReason: partial.stopReason ?? "wall_clock",
        error:
          partial.error && partial.error !== "Aborted"
            ? partial.error
            : `Exceeded task timeout (${timeoutMs} ms)`,
        durationMs: Math.max(partial.durationMs, timeoutMs),
      };
    }

    return emptyTimeoutTrace(taskId, timeoutMs);
  } finally {
    if (timer) clearTimeout(timer);
    input.parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

/** Convenience: compare two suite reports with gate semantics. */
export function gateCandidateAgainstBaseline(
  baseline: EvalReport,
  candidate: EvalReport,
  thresholds?: RegressionGateThresholds,
): ReportComparison {
  return compareReports(baseline, candidate, thresholds);
}
