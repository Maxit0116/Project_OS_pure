/**
 * V12-1 Path C — realworld behavioral grading regression.
 *
 * Live DeepSeek V11 failed `realworld-reactive-graph` solely because
 * `mustTouchPaths` still required `src/graph.ts` after a clean `src/memo.ts`-only
 * fix. These tests lock all 16 realworld tasks to behavioral commands + a
 * minimum changed-file floor (no brittle exact-file lists), matching V11-3
 * large-repo grading.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createAgentToolLoopEvalRunner,
  createMockReferenceRunner,
  expectedDirFor,
  gradeTask,
  REALWORLD_EVAL_TASKS,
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

/**
 * Oracle memo.ts uses `unsubscribe` from graph.ts. A valid alternative keeps
 * the fixture graph helpers and unsubscribes via `DepNode.subscribers.delete`.
 */
function memoOnlyFixFromOracle(expectedId: string): string {
  const oracle = readFileSync(
    join(expectedDirFor(expectedId), "src/memo.ts"),
    "utf8",
  );
  return oracle
    .replace(
      'import { newNodeId, subscribe, unsubscribe, type DepNode } from "./graph.ts";',
      'import { newNodeId, subscribe, type DepNode } from "./graph.ts";',
    )
    .replace(/unsubscribe\(([^,]+),\s*([^)]+)\)/g, "$1.subscribers.delete($2)");
}

describe("V12-1 realworld behavioral grading", () => {
  it("forbids brittle mustTouchPaths / mustNotTouchPaths / fileAssertions on all 16 tasks", () => {
    expect(REALWORLD_EVAL_TASKS).toHaveLength(16);
    for (const task of REALWORLD_EVAL_TASKS) {
      expect(task.grading.mustTouchPaths ?? []).toEqual([]);
      expect(task.grading.mustNotTouchPaths ?? []).toEqual([]);
      expect(task.grading.fileAssertions ?? []).toEqual([]);
      expect(task.grading.minChangedPaths).toBeGreaterThanOrEqual(1);
      const kinds = (task.grading.commands ?? []).map((c) => c.kind).sort();
      expect(kinds).toEqual(["test", "typecheck"]);
      const promptText = [task.prompt, ...(task.followUps ?? [])]
        .join("\n")
        .toLowerCase();
      expect(promptText).toMatch(/behavioral/);
    }
  });

  it("unpatched fixtures fail grading (empty no-op cannot pass)", () => {
    for (const task of REALWORLD_EVAL_TASKS) {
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

  it("accepts a valid memo.ts-only reactive-graph fix that skips graph.ts", () => {
    const task = REALWORLD_EVAL_TASKS.find(
      (t) => t.id === "realworld-reactive-graph",
    );
    expect(task).toBeDefined();
    if (!task) return;

    const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
    const memoFix = memoOnlyFixFromOracle(task.expectedId ?? task.id);
    writeWorkspaceFile(workspaceDir, "src/memo.ts", memoFix);

    const grade = gradeTask({
      task,
      workspaceDir,
      trace: {
        ...TRACE,
        taskId: task.id,
        filesWritten: ["src/memo.ts"],
      },
    });
    expect(grade.passed).toBe(true);
    expect(grade.changedPaths).toEqual(["src/memo.ts"]);
    expect(grade.changedPaths).not.toContain("src/graph.ts");
  }, 120_000);

  it("passes all 16 tasks with mock-reference runner", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: REALWORLD_EVAL_TASKS,
    });
    expect(report.passed).toBe(16);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 300_000);

  it("passes all 16 tasks with Path A tool-loop oracle runner", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: REALWORLD_EVAL_TASKS,
    });
    expect(report.passed).toBe(16);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 420_000);
});
