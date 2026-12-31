/**
 * V24/V27 tier3-engineering suite regression.
 *
 * Unpatched fixtures must fail grading 8/8; gold overlays must pass 8/8.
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

describe("V27 tier3-engineering suite", () => {
  it("catalog has exactly 8 tier3-engineering tasks", () => {
    expect(TIER3_ENGINEERING_EVAL_TASKS).toHaveLength(8);
    expect(filterCodingTasksBySuite("tier3-engineering")).toHaveLength(8);
    for (const task of TIER3_ENGINEERING_EVAL_TASKS) {
      expect(task.suites).toEqual(["tier3-engineering"]);
    }
    expect(TIER3_ENGINEERING_EVAL_TASKS.map((t) => t.id)).toEqual([
      "tier3-ts-multimodule-di-refactor",
      "tier3-async-lock-deadlock-fix",
      "tier3-event-sourcing-snapshot-migration",
      "tier3-protocol-framing-backpressure",
      "tier3-circular-dep-barrel-refactor",
      "tier3-idempotent-retry-queue",
      "tier3-wal-crash-recovery",
      "tier3-sse-proxy-backpressure-resume",
    ]);
  });

  it("unpatched fixtures fail grading 8/8", () => {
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

  it("gold overlays pass grading 8/8", () => {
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
