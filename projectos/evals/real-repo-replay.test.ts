/**
 * V13-1 Path C — Full-Repo Commit-Replay Benchmark regression.
 *
 * Locks blind prompts (zero file paths), unpatched baseline failures, and
 * 6/6 Pass@1 for `--runner mock` / `--runner tool-loop` on
 * `--suite real-repo-replay`.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createAgentToolLoopEvalRunner,
  createMockReferenceRunner,
  gradeTask,
  materializeFixture,
  REAL_REPO_REPLAY_EVAL_TASKS,
  runEvalSuite,
} from "./index.js";
import {
  countSnapshotTsSources,
  materializeRealRepoReplayWorkspace,
  projectosRootForReplay,
  smokeBehavioralGrade,
} from "./suites/real-repo-replay/index.js";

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

/** File-path-ish tokens that must never appear in blind prompts. */
const PATH_HINT_RE =
  /\b(?:services|contracts|client|persistence|scripts|packages|src)\/[A-Za-z0-9_./-]+\.(?:ts|js|mjs)\b|\b[\w-]+\.(?:ts|js|mjs)\b|\bline\s+\d+\b/i;

describe("V13-1 real-repo-replay full-repo benchmark", () => {
  it("snapshots hundreds of real projectos TypeScript sources", () => {
    const { workspaceDir, dispose } = materializeRealRepoReplayWorkspace(
      "real-repo-replay-hang-heredoc",
    );
    disposers.push(dispose);
    const count = countSnapshotTsSources(workspaceDir);
    expect(count).toBeGreaterThanOrEqual(400);
    expect(projectosRootForReplay()).toMatch(/projectos$/);
    // evals/ must not leak gold patches into the agent workspace.
    expect(existsSync(join(workspaceDir, "evals"))).toBe(false);
  }, 120_000);

  it("all 6 prompts have ZERO file paths / line numbers", () => {
    expect(REAL_REPO_REPLAY_EVAL_TASKS).toHaveLength(6);
    for (const task of REAL_REPO_REPLAY_EVAL_TASKS) {
      expect(task.suites).toEqual(["real-repo-replay"]);
      expect(task.prompt).not.toMatch(PATH_HINT_RE);
      expect(task.grading.mustTouchPaths ?? []).toEqual([]);
      expect(task.grading.mustNotTouchPaths ?? []).toEqual([]);
      expect(task.grading.fileAssertions ?? []).toEqual([]);
      expect(task.grading.minChangedPaths).toBeGreaterThanOrEqual(1);
      const kinds = (task.grading.commands ?? []).map((c) => c.kind).sort();
      expect(kinds).toEqual(["test", "typecheck"]);
    }
  });

  it("unpatched bug-injected baseline fails grading on every task", () => {
    for (const task of REAL_REPO_REPLAY_EVAL_TASKS) {
      const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: { ...TRACE, taskId: task.id },
      });
      expect(grade.passed, task.id).toBe(false);
      expect(
        grade.reasons.some(
          (r) =>
            /Expected at least \d+ changed path/u.test(r) ||
            /Command failed/u.test(r),
        ),
        `${task.id}: ${grade.reasons.join("; ")}`,
      ).toBe(true);
    }
  }, 600_000);

  it("smoke: each task fails unpatched and passes with gold overlay", () => {
    for (const task of REAL_REPO_REPLAY_EVAL_TASKS) {
      const smoke = smokeBehavioralGrade(
        task.id as Parameters<typeof smokeBehavioralGrade>[0],
      );
      expect(smoke.unpatchedFailed, `${task.id} unpatched\n${smoke.detail}`).toBe(
        true,
      );
      expect(smoke.patchedPassed, `${task.id} patched\n${smoke.detail}`).toBe(
        true,
      );
    }
  }, 900_000);

  it("passes all 6 tasks with mock-reference runner", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: REAL_REPO_REPLAY_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 900_000);

  it("passes all 6 tasks with Path A tool-loop oracle runner", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: REAL_REPO_REPLAY_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 900_000);
});
