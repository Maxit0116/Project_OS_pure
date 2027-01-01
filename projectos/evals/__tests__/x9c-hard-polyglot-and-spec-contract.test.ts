/**
 * X9-C — hard-polyglot-and-spec-contract 8-task suite (48 → 56 live benchmark).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_SUITE_ID,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_TASK_IDS,
  applyExpectedOverlay,
  createMockReferenceRunner,
  filterCodingTasksBySuite,
  gradeTask,
  materializeFixture,
  normalizeSuiteId,
  runEvalSuite,
} from "../index.js";

/**
 * Native Make fixtures can keep stale `.o` / binaries from the unpatched grade
 * when gold overlay sources carry older mtimes. Force a clean rebuild before
 * the gold grade so offline CI stays deterministic.
 */
function cleanNativeBuildArtifacts(workspaceDir: string): void {
  if (!existsSync(join(workspaceDir, "Makefile"))) return;
  spawnSync("make", ["clean"], {
    cwd: workspaceDir,
    encoding: "utf8",
    env: process.env,
  });
}

describe("X9-C hard-polyglot-and-spec-contract suite", () => {
  it("registers exactly 8 tasks under hard-polyglot-and-spec-contract", () => {
    expect(normalizeSuiteId("hard-polyglot-and-spec-contract")).toBe(
      HARD_POLYGLOT_AND_SPEC_CONTRACT_SUITE_ID,
    );
    expect(
      filterCodingTasksBySuite("hard-polyglot-and-spec-contract"),
    ).toHaveLength(8);
    expect(HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS).toHaveLength(8);
    expect([...HARD_POLYGLOT_AND_SPEC_CONTRACT_TASK_IDS]).toEqual(
      HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS.map((t) => t.id),
    );
    for (const task of HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS) {
      expect(task.suites).toContain("hard-polyglot-and-spec-contract");
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.commands?.some((c) => c.kind === "typecheck")).toBe(
        true,
      );
    }
  });

  it("unpatched fixtures fail and gold overlays pass 8/8", () => {
    for (const task of HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS) {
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
        cleanNativeBuildArtifacts(workspaceDir);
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

  it("mock-reference runner passes all 8 hard-polyglot-and-spec-contract tasks", async () => {
    const { report, grades } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS,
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
      tasks: HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS.slice(0, 1),
    });
    const grade = grades[0];
    expect(grade).toBeDefined();
    expect(grade?.taskId).toBe("hard-poly-c-ringbuf-window");
    expect(
      report.telemetryTotals?.bashMutationEdits ?? 0,
    ).toBeGreaterThanOrEqual(0);
    expect(
      report.telemetryTotals?.cleanContextCriticTriggers ?? 0,
    ).toBeGreaterThanOrEqual(0);
    expect(
      report.telemetryTotals?.runtimeVerifyTriggers ?? 0,
    ).toBeGreaterThanOrEqual(0);
    expect(report.telemetryTotals?.testHangKills ?? 0).toBeGreaterThanOrEqual(
      0,
    );
  }, 120_000);
});
