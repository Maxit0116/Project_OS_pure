import { classifySuiteTrajectories, classifyTrajectory } from "./classifier.js";
import { escalateCodingTaskOnFail } from "./escalate-on-fail.js";
import {
  applyExpectedOverlay,
  materializeFixture,
} from "./fixtures.js";
import { gradeTask } from "./grader.js";
import { buildReport, compareReports } from "./report.js";
import type {
  EvalAgentRunner,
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
}

/**
 * Run every task with the given agent runner in isolated temp workspaces.
 * Optional `concurrency` enables bounded parallel task execution (live LLM).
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
}): Promise<RunSuiteResult> {
  const escalateOnFail = input.escalateOnFail === true;
  // Escalation fans out worktrees per task — keep concurrency modest when armed.
  const concurrency = escalateOnFail
    ? 1
    : Math.max(1, Math.min(input.concurrency ?? 1, 16));
  const grades: EvalGradeResult[] = new Array(input.tasks.length);
  const traces: EvalRunTrace[] = new Array(input.tasks.length);

  const runOne = async (task: EvalTaskDefinition, index: number): Promise<void> => {
    if (input.signal?.aborted) {
      throw new Error("Eval suite aborted");
    }
    const { workspaceDir, dispose } = materializeFixture(fixtureIdOf(task));
    try {
      const timeoutMs = task.timeoutMs ?? 60_000;
      let trace = await runWithTimeout({
        taskId: task.id,
        timeoutMs,
        ...(input.signal !== undefined ? { parentSignal: input.signal } : {}),
        run: (signal) =>
          input.runner.runTask({
            task,
            workspaceDir,
            signal,
          }),
      });
      let grade = gradeTask({ task, workspaceDir, trace });
      if (!grade.passed && escalateOnFail) {
        const escalated = await escalateCodingTaskOnFail({
          task,
          workspaceDir,
          runner: input.runner,
          primaryGrade: grade,
          primaryTrace: trace,
          ...(input.signal !== undefined ? { signal: input.signal } : {}),
          ...(input.mockGoldEscalation === true
            ? { mockGoldCandidate: true }
            : {}),
        });
        grade = escalated.grade;
        trace = escalated.trace;
      }
      traces[index] = trace;
      const trajectoryClassification = classifyTrajectory({
        task,
        trace,
        grade,
      });
      // Prefer classifier primary when it disagrees with the first grader signal.
      const enriched: EvalGradeResult = {
        ...grade,
        trajectoryClassification,
        failureTaxonomy: grade.passed
          ? null
          : (trajectoryClassification?.primary ?? grade.failureTaxonomy),
      };
      grades[index] = enriched;
    } finally {
      dispose();
    }
  };

  if (concurrency <= 1) {
    for (let i = 0; i < input.tasks.length; i += 1) {
      await runOne(input.tasks[i]!, i);
    }
  } else {
    let next = 0;
    const workers = Array.from(
      { length: Math.min(concurrency, input.tasks.length) },
      async () => {
        while (true) {
          const index = next;
          next += 1;
          if (index >= input.tasks.length) return;
          await runOne(input.tasks[index]!, index);
        }
      },
    );
    await Promise.all(workers);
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
  });
  return { report, grades, traces };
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
