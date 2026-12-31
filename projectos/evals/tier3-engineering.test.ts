/**
 * V24/V27/V29 tier3-engineering suite regression.
 *
 * Unpatched fixtures must fail grading 12/12; gold overlays must pass 12/12.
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

describe("V29 tier3-engineering suite", () => {
  it("catalog has exactly 12 tier3-engineering tasks", () => {
    expect(TIER3_ENGINEERING_EVAL_TASKS).toHaveLength(12);
    expect(filterCodingTasksBySuite("tier3-engineering")).toHaveLength(12);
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
      "tier3-event-sourcing-outbox-idempotency",
      "tier3-incremental-dag-cache-invalidation",
      "tier3-streaming-json-framer-backpressure",
      "tier3-rbac-policy-inheritance-conflict",
    ]);
  });

  it("unpatched fixtures fail grading 12/12", () => {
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

  it("gold overlays pass grading 12/12", () => {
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
