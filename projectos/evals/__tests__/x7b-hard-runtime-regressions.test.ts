/**
 * X7-B — hard-runtime-regressions 8-task suite (4 X5-B + 4 new).
 */
import { describe, expect, it } from "vitest";

import {
  HARD_RUNTIME_REGRESSION_EVAL_TASKS,
  HARD_RUNTIME_REGRESSION_SUITE_ID,
  HARD_RUNTIME_REGRESSION_TASK_IDS,
  applyExpectedOverlay,
  createMockReferenceRunner,
  filterCodingTasksBySuite,
  gradeTask,
  materializeFixture,
  normalizeSuiteId,
  runEvalSuite,
} from "../index.js";

describe("X7-B hard-runtime-regressions suite", () => {
  it("registers exactly 8 tasks under hard-runtime-regressions", () => {
    expect(normalizeSuiteId("hard-runtime-regressions")).toBe(
      HARD_RUNTIME_REGRESSION_SUITE_ID,
    );
    expect(filterCodingTasksBySuite("hard-runtime-regressions")).toHaveLength(8);
    expect(HARD_RUNTIME_REGRESSION_EVAL_TASKS).toHaveLength(8);
    expect([...HARD_RUNTIME_REGRESSION_TASK_IDS]).toEqual(
      HARD_RUNTIME_REGRESSION_EVAL_TASKS.map((t) => t.id),
    );
    for (const task of HARD_RUNTIME_REGRESSION_EVAL_TASKS) {
      expect(task.suites).toContain("hard-runtime-regressions");
    }
  });

  it("unpatched fixtures fail and gold overlays pass 8/8", () => {
    for (const task of HARD_RUNTIME_REGRESSION_EVAL_TASKS) {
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
  }, 360_000);

  it("mock-reference runner passes all 8 hard-runtime regressions", async () => {
    const { report, grades } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: HARD_RUNTIME_REGRESSION_EVAL_TASKS,
    });
    const failures = grades
      .filter((g) => !g.passed)
      .map((g) => `${g.taskId}: ${g.reasons.join("; ")}`);
    expect(failures, failures.join(" | ") || "all passed").toEqual([]);
    expect(report.passed).toBe(8);
  }, 360_000);
});
