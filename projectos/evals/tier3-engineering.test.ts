/**
 * V24 tier3-engineering suite regression.
 *
 * Unpatched fixtures must fail grading 4/4; gold overlays must pass 4/4.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  applyExpectedOverlay,
  filterCodingTasksBySuite,
  gradeTask,
  materializeFixture,
  TIER3_ENGINEERING_EVAL_TASKS,
} from "./index.js";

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

const TRACE = {
  turns: 1,
  durationMs: 1,
  toolCalls: [{ name: "edit_patch", ok: true }],
  filesWritten: ["src"] as string[],
};

describe("V24 tier3-engineering suite", () => {
  it("catalog has exactly 4 tier3-engineering tasks", () => {
    expect(TIER3_ENGINEERING_EVAL_TASKS).toHaveLength(4);
    expect(filterCodingTasksBySuite("tier3-engineering")).toHaveLength(4);
    for (const task of TIER3_ENGINEERING_EVAL_TASKS) {
      expect(task.suites).toEqual(["tier3-engineering"]);
    }
  });

  it("unpatched fixtures fail grading 4/4", () => {
    for (const task of TIER3_ENGINEERING_EVAL_TASKS) {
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

  it("gold overlays pass grading 4/4", () => {
    for (const task of TIER3_ENGINEERING_EVAL_TASKS) {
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
});