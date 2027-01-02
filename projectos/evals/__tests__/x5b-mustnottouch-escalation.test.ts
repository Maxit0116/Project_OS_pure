/**
 * X5-B — mustNotTouchPaths wiring + escalation telemetry + hard regressions.
 */
import { describe, expect, it } from "vitest";

import { compareAbReports, renderAbCompareMarkdown } from "../ab-compare.js";
import {
  applyMustNotTouchPromptConstraint,
  formatProtectedPathsConstraint,
  protectedPathsLoopOption,
  resolveTaskPrompts,
} from "../prompt-constraints.js";
import { buildReport } from "../report.js";
import {
  ESCALATION_CANDIDATE_CAP,
  ESCALATION_TOKEN_BUDGET_CAP,
  adaptEvalRunnerToCommitReplay,
  commitReplayGradeToEvalGrade,
  createGoldPatchRunner,
  createNoopRunner,
  getCommitReplayFixture,
  gradeCommitReplayTask,
  materializeCommitReplayFixture,
  runCommitReplaySuite,
  type CommitReplayAgentContext,
  type CommitReplayAgentRunner,
} from "../multi-lang-commit-replay/index.js";
import {
  X5B_HARD_REGRESSION_EVAL_TASKS,
  X5B_HARD_REGRESSION_SUITE_ID,
  applyExpectedOverlay,
  createMockReferenceRunner,
  filterCodingTasksBySuite,
  gradeTask,
  materializeFixture,
  normalizeSuiteId,
  runEvalSuite,
} from "../index.js";
import type { EvalAgentRunner, EvalTaskDefinition } from "../types.js";

describe("X5-B prompt constraints + protectedPaths option", () => {
  it("formats and appends a concise protected-files constraint line", () => {
    expect(formatProtectedPathsConstraint([])).toBe("");
    expect(formatProtectedPathsConstraint(["package.json", "tsconfig.json"])).toBe(
      "Do not modify protected files: package.json, tsconfig.json",
    );
    const prompt = applyMustNotTouchPromptConstraint(
      "Fix the invoice math.",
      ["package.json", "tsconfig.json"],
    );
    expect(prompt).toContain("Do not modify protected files: package.json, tsconfig.json");
    // Idempotent when already present.
    expect(
      applyMustNotTouchPromptConstraint(prompt, ["package.json"]),
    ).toBe(prompt);
  });

  it("builds a forward-compatible protectedPaths loop option bag", () => {
    expect(protectedPathsLoopOption(undefined)).toEqual({});
    expect(protectedPathsLoopOption([])).toEqual({});
    expect(protectedPathsLoopOption(["package.json"])).toEqual({
      protectedPaths: ["package.json"],
    });
  });

  it("resolveTaskPrompts applies constraints to primary + follow-ups", () => {
    const prompts = resolveTaskPrompts({
      prompt: "Fix src/app.js",
      followUps: ["Also fix tests"],
      grading: { mustNotTouchPaths: ["src/lib.js"] },
    });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("Do not modify protected files: src/lib.js");
    expect(prompts[1]).toContain("Do not modify protected files: src/lib.js");
  });
});

describe("X5-B TypeScript commit-replay fixture fairness", () => {
  it("ships tsconfig.json and protects package.json + tsconfig.json", () => {
    for (const id of [
      "typescript-invoice-total",
      "typescript-async-mutex-race",
    ] as const) {
      const fixture = getCommitReplayFixture(id)!;
      expect(fixture.parentFiles["tsconfig.json"]).toBeTruthy();
      expect(fixture.mustNotTouchPaths).toEqual([
        "package.json",
        "tsconfig.json",
      ]);
      expect(fixture.prompt).toMatch(/leave both untouched/i);
      const materialize = materializeCommitReplayFixture(fixture);
      try {
        expect(materialize.prompt).toBe(fixture.prompt);
      } finally {
        materialize.dispose();
      }
    }
  });

  it("adaptEvalRunnerToCommitReplay forwards mustNotTouch into grading + prompt", async () => {
    let seen: EvalTaskDefinition | undefined;
    const runner = adaptEvalRunnerToCommitReplay({
      id: "probe",
      async runTask(ctx) {
        seen = ctx.task;
        return {
          taskId: ctx.task.id,
          turns: 1,
          durationMs: 1,
          toolCalls: [],
          filesWritten: [],
        };
      },
    } satisfies EvalAgentRunner);

    const fixture = getCommitReplayFixture("typescript-invoice-total")!;
    const materialize = materializeCommitReplayFixture(fixture);
    try {
      await runner.runTask({
        fixture,
        workspaceDir: materialize.workspaceDir,
        prompt: fixture.prompt,
      });
      expect(seen?.grading.mustNotTouchPaths).toEqual([
        "package.json",
        "tsconfig.json",
      ]);
      expect(seen?.prompt).toContain(
        "Do not modify protected files: package.json, tsconfig.json",
      );
    } finally {
      materialize.dispose();
    }
  });
});

describe("X5-B --escalate-on-fail telemetry (N=2 + token budget)", () => {
  it("exports N=2 candidate cap and token budget constants", () => {
    expect(ESCALATION_CANDIDATE_CAP).toBe(2);
    expect(ESCALATION_TOKEN_BUDGET_CAP).toBeGreaterThan(0);
  });

  it("records escalationsAttempted / escalationsRecovered / escalationTokens on gold rescue", async () => {
    let attempts = 0;
    const gold = createGoldPatchRunner();
    const runner: CommitReplayAgentRunner = {
      id: "fail-then-gold-x5b",
      async runTask(ctx: CommitReplayAgentContext) {
        attempts += 1;
        if (attempts === 1) {
          return {
            fixtureId: ctx.fixture.id,
            durationMs: 1,
            filesWritten: [],
            telemetry: {
              inputTokens: 10,
              outputTokens: 5,
              totalTokens: 15,
            },
          };
        }
        const trace = await gold.runTask(ctx);
        return {
          ...trace,
          telemetry: {
            inputTokens: 20,
            outputTokens: 10,
            totalTokens: 30,
          },
        };
      },
    };

    const fixture = getCommitReplayFixture("typescript-invoice-total")!;
    const materialize = materializeCommitReplayFixture(fixture);
    try {
      const grade = await gradeCommitReplayTask({
        fixture,
        workspaceDir: materialize.workspaceDir,
        replayHead: materialize.replayHead,
        runner,
        escalateOnFail: true,
      });
      expect(grade.escalation?.escalated).toBe(true);
      expect(grade.escalation?.escalationRecovered).toBe(true);
      expect(grade.escalation?.escalationsAttempted).toBeGreaterThan(0);
      expect(grade.escalation?.escalationsAttempted).toBeLessThanOrEqual(
        ESCALATION_CANDIDATE_CAP,
      );
      expect(grade.escalation?.escalationsRecovered).toBe(1);
      expect(grade.escalation?.escalationTokens).toBeGreaterThan(0);
      expect(grade.escalation?.escalationTokenBudgetCap).toBe(
        ESCALATION_TOKEN_BUDGET_CAP,
      );
      expect(grade.passed).toBe(true);

      const evalGrade = commitReplayGradeToEvalGrade(grade);
      expect(evalGrade.telemetry?.escalationsAttempted).toBe(
        grade.escalation?.escalationsAttempted,
      );
      expect(evalGrade.telemetry?.escalationsRecovered).toBe(1);
      expect(evalGrade.telemetry?.escalationTokens).toBeGreaterThan(0);

      const report = buildReport({
        runnerId: "fail-then-gold-x5b",
        tasks: [
          {
            id: fixture.id,
            name: fixture.name,
            category: "bugfix",
            prompt: fixture.prompt,
            grading: { minChangedPaths: 1 },
          } satisfies EvalTaskDefinition,
        ],
        grades: [evalGrade],
      });
      expect(report.telemetryTotals?.escalationsAttempted).toBeGreaterThan(0);
      expect(report.telemetryTotals?.escalationsRecovered).toBe(1);
      expect(report.telemetryTotals?.escalationTokens).toBeGreaterThan(0);

      const ab = compareAbReports(report, report);
      expect(ab.headline.escalation.baseline.escalationsAttempted).toBeGreaterThan(
        0,
      );
      const md = renderAbCompareMarkdown(ab);
      expect(md).toContain("Escalation telemetry (X5-B)");
      expect(md).toContain("escalationsAttempted");
      expect(md).toContain("escalationTokens");
    } finally {
      materialize.dispose();
    }
  }, 120_000);

  it("when armed with noop, escalates with attempted>0 and recovered=0", async () => {
    const suite = await runCommitReplaySuite({
      runner: createNoopRunner(),
      fixtures: [getCommitReplayFixture("typescript-async-mutex-race")!],
      escalateOnFail: true,
    });
    const grade = suite.grades[0]!;
    expect(grade.escalation?.escalated).toBe(true);
    expect(grade.escalation?.escalationRecovered).toBe(false);
    expect(grade.escalation?.escalationsAttempted).toBeGreaterThan(0);
    expect(grade.escalation?.escalationsAttempted).toBeLessThanOrEqual(
      ESCALATION_CANDIDATE_CAP,
    );
    expect(grade.escalation?.escalationsRecovered).toBe(0);
    expect(grade.escalation?.escalationTokenBudgetCap).toBe(
      ESCALATION_TOKEN_BUDGET_CAP,
    );
  }, 120_000);
});

describe("X5-B hard regression suite (offline gold)", () => {
  it("registers exactly 4 tasks under x5b-hard-regressions", () => {
    expect(normalizeSuiteId("x5b-hard-regressions")).toBe(
      X5B_HARD_REGRESSION_SUITE_ID,
    );
    expect(filterCodingTasksBySuite("x5b-hard-regressions")).toHaveLength(4);
    expect(X5B_HARD_REGRESSION_EVAL_TASKS).toHaveLength(4);
    for (const task of X5B_HARD_REGRESSION_EVAL_TASKS) {
      expect(task.suites).toEqual([
        "x5b-hard-regressions",
        "hard-runtime-regressions",
      ]);
    }
  });

  it("unpatched fixtures fail and gold overlays pass 4/4", () => {
    for (const task of X5B_HARD_REGRESSION_EVAL_TASKS) {
      const { workspaceDir, dispose } = materializeFixture(
        task.fixtureId ?? task.id,
      );
      try {
        const failing = gradeTask({
          task,
          workspaceDir,
          trace: {
            taskId: task.id,
            turns: 1,
            durationMs: 1,
            toolCalls: [{ name: "edit_patch", ok: true }],
            filesWritten: ["src"],
          },
        });
        expect(
          failing.passed,
          `${task.id} unpatched should fail: ${failing.reasons.join("; ")}`,
        ).toBe(false);

        applyExpectedOverlay(workspaceDir, task.expectedId ?? task.id);
        const gold = gradeTask({
          task,
          workspaceDir,
          trace: {
            taskId: task.id,
            turns: 1,
            durationMs: 1,
            toolCalls: [{ name: "edit_patch", ok: true }],
            filesWritten: ["src"],
          },
        });
        expect(
          gold.passed,
          `${task.id} gold should pass: ${gold.reasons.join("; ")}`,
        ).toBe(true);
      } finally {
        dispose();
      }
    }
  }, 300_000);

  it("mock-reference runner passes all 4 hard regressions", async () => {
    const { report, grades } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: X5B_HARD_REGRESSION_EVAL_TASKS,
    });
    const failures = grades
      .filter((g) => !g.passed)
      .map((g) => `${g.taskId}: ${g.reasons.join("; ")}`);
    expect(failures, failures.join(" | ") || "all passed").toEqual([]);
    expect(report.passed).toBe(4);
  }, 300_000);

  it("schema migration task protects settings.json / package.json / tsconfig.json", () => {
    const task = X5B_HARD_REGRESSION_EVAL_TASKS.find(
      (t) => t.id === "x5b-schema-migration-protected-config",
    );
    expect(task?.grading.mustNotTouchPaths).toEqual([
      "src/config/settings.json",
      "package.json",
      "tsconfig.json",
    ]);
    expect(task?.prompt).toContain("Do not modify protected files:");
  });
});
