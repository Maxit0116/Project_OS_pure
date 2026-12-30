import { classifySuiteTrajectories, classifyTrajectory } from "./classifier.js";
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
}): Promise<RunSuiteResult> {
  const concurrency = Math.max(1, Math.min(input.concurrency ?? 1, 16));
  const grades: EvalGradeResult[] = new Array(input.tasks.length);
  const traces: EvalRunTrace[] = new Array(input.tasks.length);

  const runOne = async (task: EvalTaskDefinition, index: number): Promise<void> => {
    if (input.signal?.aborted) {
      throw new Error("Eval suite aborted");
    }
    const { workspaceDir, dispose } = materializeFixture(fixtureIdOf(task));
    try {
      const timeoutMs = task.timeoutMs ?? 60_000;
      const trace = await runWithTimeout(
        input.runner.runTask({
          task,
          workspaceDir,
          ...(input.signal ? { signal: input.signal } : {}),
        }),
        timeoutMs,
        task.id,
      );
      traces[index] = trace;
      const grade = gradeTask({ task, workspaceDir, trace });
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

async function runWithTimeout(
  promise: Promise<EvalRunTrace>,
  timeoutMs: number,
  taskId: string,
): Promise<EvalRunTrace> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<EvalRunTrace>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            taskId,
            turns: 0,
            durationMs: timeoutMs,
            toolCalls: [],
            filesWritten: [],
            timedOut: true,
            error: `Exceeded task timeout (${timeoutMs} ms)`,
          });
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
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
