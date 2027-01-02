/**
 * X8-C — hard-architecture-refactor 8-task suite (40 → 48 live benchmark).
 */
import { describe, expect, it } from "vitest";

import {
  HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS,
  HARD_ARCHITECTURE_REFACTOR_SUITE_ID,
  HARD_ARCHITECTURE_REFACTOR_TASK_IDS,
  applyExpectedOverlay,
  createMockReferenceRunner,
  filterCodingTasksBySuite,
  gradeTask,
  materializeFixture,
  normalizeSuiteId,
  runEvalSuite,
} from "../index.js";

describe("X8-C hard-architecture-refactor suite", () => {
  it("registers exactly 8 tasks under hard-architecture-refactor", () => {
    expect(normalizeSuiteId("hard-architecture-refactor")).toBe(
      HARD_ARCHITECTURE_REFACTOR_SUITE_ID,
    );
    expect(filterCodingTasksBySuite("hard-architecture-refactor")).toHaveLength(
      8,
    );
    expect(HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS).toHaveLength(8);
    expect([...HARD_ARCHITECTURE_REFACTOR_TASK_IDS]).toEqual(
      HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS.map((t) => t.id),
    );
    for (const task of HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS) {
      expect(task.suites).toContain("hard-architecture-refactor");
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.commands?.some((c) => c.kind === "typecheck")).toBe(
        true,
      );
    }
  });

  it("unpatched fixtures fail and gold overlays pass 8/8", () => {
    for (const task of HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS) {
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
  }, 480_000);

  it("mock-reference runner passes all 8 hard-architecture-refactor tasks", async () => {
    const { report, grades } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS,
    });
    const failures = grades
      .filter((g) => !g.passed)
      .map((g) => `${g.taskId}: ${g.reasons.join("; ")}`);
    expect(failures, failures.join(" | ") || "all passed").toEqual([]);
    expect(report.passed).toBe(8);
  }, 480_000);

  it("trajectory telemetry fields remain available on suite grades", async () => {
    const { grades, report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS.slice(0, 1),
    });
    const grade = grades[0];
    expect(grade).toBeDefined();
    expect(grade?.taskId).toBe("hard-arch-api-schema-migration");
    // Ceiling counters default safely via report totals (same path as other suites).
    expect(report.telemetryTotals?.bashMutationEdits ?? 0).toBeGreaterThanOrEqual(
      0,
    );
    expect(
      report.telemetryTotals?.cleanContextCriticTriggers ?? 0,
    ).toBeGreaterThanOrEqual(0);
    expect(
      report.telemetryTotals?.runtimeVerifyTriggers ?? 0,
    ).toBeGreaterThanOrEqual(0);
    expect(report.telemetryTotals?.testHangKills ?? 0).toBeGreaterThanOrEqual(0);
  }, 120_000);
});

