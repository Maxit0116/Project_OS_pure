/**
 * V17 hard-engineering suite regression.
 *
 * Unpatched fixtures must fail grading 6/6; gold and mock-reference must pass 6/6.
 */
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import {
  applyExpectedOverlay,
  createMockReferenceRunner,
  gradeTask,
  HARD_ENGINEERING_EVAL_TASKS,
  materializeFixture,
  runEvalSuite,
} from "./index.js";
import {
  buildHardEngFullstackSpec,
  HARD_ENG_FULLSTACK_TASK_ID,
} from "./suites/hard-engineering/index.js";
import {
  formatRuntimeVerificationDiagnostic,
  runRuntimeVerification,
} from "../services/harness/runtime-verifier.js";

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function trackMaterialize(fixtureId: string): string {
  const { workspaceDir, dispose } = materializeFixture(fixtureId);
  disposers.push(dispose);
  return workspaceDir;
}

async function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(true));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(false));
    });
  });
}

const TRACE = {
  turns: 1,
  durationMs: 1,
  toolCalls: [{ name: "edit_patch", ok: true }],
  filesWritten: ["src"] as string[],
};

describe("V17 hard-engineering suite", () => {
  it("catalog has exactly 6 hard-engineering tasks", () => {
    expect(HARD_ENGINEERING_EVAL_TASKS).toHaveLength(6);
    for (const task of HARD_ENGINEERING_EVAL_TASKS) {
      expect(task.suites).toEqual(["hard-engineering"]);
    }
  });

  it("unpatched fixtures fail grading 6/6", () => {
    for (const task of HARD_ENGINEERING_EVAL_TASKS) {
      const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: { ...TRACE, taskId: task.id },
      });
      expect(grade.passed, `${task.id} unpatched: ${grade.reasons.join("; ")}`).toBe(
        false,
      );
    }
  }, 300_000);

  it("gold overlays pass grading 6/6", () => {
    for (const task of HARD_ENGINEERING_EVAL_TASKS) {
      const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
      applyExpectedOverlay(workspaceDir, task.expectedId ?? task.id);
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: { ...TRACE, taskId: task.id },
      });
      expect(grade.passed, `${task.id} gold: ${grade.reasons.join("; ")}`).toBe(
        true,
      );
    }
  }, 300_000);

  it("fullstack unpatched fails live verification including port cleanup", async () => {
    const task = HARD_ENGINEERING_EVAL_TASKS.find(
      (t) => t.id === HARD_ENG_FULLSTACK_TASK_ID,
    );
    expect(task).toBeDefined();
    const workspaceDir = trackMaterialize(task!.fixtureId ?? task!.id);
    const spec = buildHardEngFullstackSpec(workspaceDir);
    const result = await runRuntimeVerification(spec);
    expect(
      result.passed,
      formatRuntimeVerificationDiagnostic(result),
    ).toBe(false);
    if (result.port) {
      await new Promise((r) => setTimeout(r, 700));
      expect(await portInUse(result.port)).toBe(false);
    }
  }, 60_000);

  it("passes all 6 tasks with mock-reference runner", async () => {
    const { report, grades } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: HARD_ENGINEERING_EVAL_TASKS,
    });
    const failures = grades
      .filter((g) => !g.passed)
      .map((g) => `${g.taskId}: ${g.reasons.join("; ")}`);
    expect(failures, failures.join(" | ") || "all passed").toEqual([]);
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 300_000);
});