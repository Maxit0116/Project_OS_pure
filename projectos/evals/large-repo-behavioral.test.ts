/**
 * V11-3 Path C — large-repo behavioral grading regression.
 *
 * Live DeepSeek V10 failed `large-repo-idempotency-ttl-race` solely because
 * `mustTouchPaths` still required `packages/store/types.ts` even after a clean
 * store/middleware fix. These tests lock grading to behavioral commands + a
 * minimum changed-file floor (no brittle exact-file lists).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createAgentToolLoopEvalRunner,
  createMockReferenceRunner,
  expectedDirFor,
  gradeTask,
  LARGE_REPO_EVAL_TASKS,
  materializeFixture,
  runEvalSuite,
  writeWorkspaceFile,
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
  filesWritten: [] as string[],
};

describe("V11-3 large-repo behavioral grading", () => {
  it("forbids brittle mustTouchPaths / mustNotTouchPaths / fileAssertions on all 6 tasks", () => {
    expect(LARGE_REPO_EVAL_TASKS).toHaveLength(6);
    for (const task of LARGE_REPO_EVAL_TASKS) {
      expect(task.grading.mustTouchPaths ?? []).toEqual([]);
      expect(task.grading.mustNotTouchPaths ?? []).toEqual([]);
      expect(task.grading.fileAssertions ?? []).toEqual([]);
      expect(task.grading.minChangedPaths).toBeGreaterThanOrEqual(1);
      const kinds = (task.grading.commands ?? []).map((c) => c.kind).sort();
      expect(kinds).toEqual(["test", "typecheck"]);
      expect(task.prompt.toLowerCase()).toMatch(/behavioral/);
    }
  });

  it("unpatched fixtures fail grading (empty no-op cannot pass)", () => {
    for (const task of LARGE_REPO_EVAL_TASKS) {
      const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: { ...TRACE, taskId: task.id },
      });
      expect(grade.passed).toBe(false);
      expect(grade.changedPaths).toEqual([]);
      expect(
        grade.reasons.some(
          (r) =>
            /Expected at least \d+ changed path/u.test(r) ||
            /Command failed/u.test(r),
        ),
      ).toBe(true);
    }
  }, 300_000);

  it("accepts a valid alternative idempotency fix that skips distractor types.ts", () => {
    const task = LARGE_REPO_EVAL_TASKS.find(
      (t) => t.id === "large-repo-idempotency-ttl-race",
    );
    expect(task).toBeDefined();
    if (!task) return;

    const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
    // Apply only the real store fix — leave packages/store/types.ts and the
    // cosmetic middleware rename untouched (mirrors the DeepSeek live fix).
    const storeFix = readFileSync(
      join(expectedDirFor(task.expectedId ?? task.id), "packages/store/idempotency.ts"),
      "utf8",
    );
    writeWorkspaceFile(workspaceDir, "packages/store/idempotency.ts", storeFix);

    const grade = gradeTask({
      task,
      workspaceDir,
      trace: {
        ...TRACE,
        taskId: task.id,
        filesWritten: ["packages/store/idempotency.ts"],
      },
    });
    expect(grade.passed).toBe(true);
    expect(grade.changedPaths).toEqual(["packages/store/idempotency.ts"]);
    expect(grade.changedPaths).not.toContain("packages/store/types.ts");
  }, 120_000);

  it("passes all 6 tasks with mock-reference runner", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: LARGE_REPO_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 300_000);

  it("passes all 6 tasks with Path A tool-loop oracle runner", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: LARGE_REPO_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 420_000);
});
