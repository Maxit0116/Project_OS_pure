/**
 * AG-13 parallel git worktree isolation & rollback stress scenario.
 *
 * Spawns concurrent isolated worktrees with non-overlapping ownership, verifies
 * zero cross-worktree file contamination, then proves git snapshot rollback
 * restores a failed edit path cleanly without disturbing HEAD/index.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import {
  captureGitSnapshot,
  cleanupWorktree,
  createIsolatedWorktree,
  diffSinceSnapshot,
  mergeWorktreeBack,
  rollbackToSnapshot,
} from "../../../services/agent-tool-loop/sandbox/index.js";
import type { StressScenario, StressScenarioResult } from "../types.js";

function runGit(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "git failed");
  }
  return (result.stdout ?? "").trim();
}

function initRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "po-stress-wt-"));
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "eval@projectos.test"]);
  runGit(root, ["config", "user.name", "Eval Stress"]);
  mkdirSync(join(root, "src/module-a"), { recursive: true });
  mkdirSync(join(root, "src/module-b"), { recursive: true });
  mkdirSync(join(root, "src/module-c"), { recursive: true });
  writeFileSync(join(root, "src/module-a/index.js"), "export const a = 1;\n", "utf8");
  writeFileSync(join(root, "src/module-b/index.js"), "export const b = 1;\n", "utf8");
  writeFileSync(join(root, "src/module-c/index.js"), "export const c = 1;\n", "utf8");
  writeFileSync(join(root, "README.md"), "root\n", "utf8");
  runGit(root, ["add", "."]);
  runGit(root, ["commit", "-m", "init"]);
  return root;
}

export const worktreeIsolationScenario: StressScenario = {
  id: "stress-parallel-worktree-isolation",
  name: "Parallel worktree isolation + snapshot rollback",
  category: "worktree_stress",
  timeoutMs: 30_000,
  async run(signal?: AbortSignal): Promise<StressScenarioResult> {
    const started = Date.now();
    const reasons: string[] = [];
    let root: string | null = null;
    let contaminationEvents = 0;
    let rollbackRestored = 0;

    try {
      if (signal?.aborted) {
        return fail(started, ["Aborted before start"]);
      }
      root = initRepo();
      const headBefore = runGit(root, ["rev-parse", "HEAD"]);

      const wtA = createIsolatedWorktree(root, {
        id: "agent-a",
        ownedPaths: ["src/module-a"],
      });
      const wtB = createIsolatedWorktree(root, {
        id: "agent-b",
        ownedPaths: ["src/module-b"],
      });
      const wtC = createIsolatedWorktree(root, {
        id: "agent-c",
        ownedPaths: ["src/module-c"],
      });

      // Concurrent-style mutations inside each worktree.
      writeFileSync(
        join(wtA.path, "src/module-a/index.js"),
        "export const a = 42;\n",
        "utf8",
      );
      writeFileSync(
        join(wtB.path, "src/module-b/index.js"),
        "export const b = 99;\n",
        "utf8",
      );
      writeFileSync(
        join(wtC.path, "src/module-c/index.js"),
        "export const c = 7;\n",
        "utf8",
      );

      // Cross-contamination checks: each worktree is an isolated checkout from
      // the shared base, so peer mutations must not appear in sibling trees.
      const aSeesB = readFileSync(join(wtA.path, "src/module-b/index.js"), "utf8");
      const aSeesC = readFileSync(join(wtA.path, "src/module-c/index.js"), "utf8");
      if (aSeesB.includes("99") || aSeesC.includes("7")) {
        contaminationEvents += 1;
        reasons.push("worktree A observed B/C mutations (contamination)");
      }
      const bSeesA = readFileSync(join(wtB.path, "src/module-a/index.js"), "utf8");
      if (bSeesA.includes("42")) {
        contaminationEvents += 1;
        reasons.push("worktree B observed A mutations (contamination)");
      }

      // Main workspace must still be pristine until merge.
      if (readFileSync(join(root, "src/module-a/index.js"), "utf8") !== "export const a = 1;\n") {
        contaminationEvents += 1;
        reasons.push("main module-a mutated before merge");
      }

      const mergeA = mergeWorktreeBack(root, "agent-a");
      const mergeB = mergeWorktreeBack(root, "agent-b");
      if (!mergeA.ok || !mergeB.ok) {
        reasons.push("expected clean merges for A and B");
      }
      if (readFileSync(join(root, "src/module-a/index.js"), "utf8") !== "export const a = 42;\n") {
        reasons.push("module-a merge did not land");
      }
      if (readFileSync(join(root, "src/module-b/index.js"), "utf8") !== "export const b = 99;\n") {
        reasons.push("module-b merge did not land");
      }
      // C stays unmerged (failed agent path).

      // Snapshot after successful merges — rollback target for a later failed edit.
      // Commit merged index state so the shadow snapshot captures A/B results.
      runGit(root, ["add", "-A"]);
      runGit(root, ["commit", "-m", "merge agent-a and agent-b"]);
      const headAfterMerge = runGit(root, ["rev-parse", "HEAD"]);
      const snap = captureGitSnapshot(root, {
        id: "post-merge",
        message: "after successful parallel merges",
      });

      // Failed edit on main: sabotage owned files + leave junk.
      writeFileSync(
        join(root, "src/module-a/index.js"),
        "export const a = 'FAILED_EDIT';\n",
        "utf8",
      );
      writeFileSync(
        join(root, "src/module-c/index.js"),
        "export const c = 'FAILED_EDIT';\n",
        "utf8",
      );
      writeFileSync(join(root, "junk-failed.txt"), "should vanish\n", "utf8");

      const dirty = diffSinceSnapshot(root, snap.id);
      if (dirty.clean) {
        reasons.push("expected dirty tree before rollback");
      }

      const rolled = rollbackToSnapshot(root, snap.id);
      if (!rolled.headUnchanged) {
        reasons.push("rollback moved HEAD");
      }
      if (!rolled.indexUnchanged) {
        reasons.push("rollback mutated real index");
      }
      rollbackRestored = rolled.restoredFiles.length + rolled.removedFiles.length;
      if (runGit(root, ["rev-parse", "HEAD"]) !== headAfterMerge) {
        reasons.push("HEAD changed after rollback");
      }
      if (runGit(root, ["rev-parse", "HEAD"]) === headBefore) {
        reasons.push("unexpectedly rolled past merge commit");
      }
      if (readFileSync(join(root, "src/module-a/index.js"), "utf8") !== "export const a = 42;\n") {
        reasons.push("rollback failed to restore merged module-a");
      }
      if (readFileSync(join(root, "src/module-b/index.js"), "utf8") !== "export const b = 99;\n") {
        reasons.push("rollback failed to restore merged module-b");
      }
      if (readFileSync(join(root, "src/module-c/index.js"), "utf8") !== "export const c = 1;\n") {
        reasons.push("rollback failed to restore pristine module-c");
      }
      if (existsSync(join(root, "junk-failed.txt"))) {
        reasons.push("rollback left failed untracked junk");
      }
      if (!diffSinceSnapshot(root, snap.id).clean) {
        reasons.push("tree not clean vs snapshot after rollback");
      }

      cleanupWorktree(root, "agent-a", { deleteBranch: true });
      cleanupWorktree(root, "agent-b", { deleteBranch: true });
      cleanupWorktree(root, "agent-c", { deleteBranch: true });
      if (existsSync(wtA.path) || existsSync(wtB.path) || existsSync(wtC.path)) {
        reasons.push("worktree paths still exist after cleanup");
      }

      const passed = reasons.length === 0 && contaminationEvents === 0;
      return {
        scenarioId: "stress-parallel-worktree-isolation",
        name: worktreeIsolationScenario.name,
        category: "worktree_stress",
        passed,
        durationMs: Math.max(1, Date.now() - started),
        reasons,
        failureTaxonomy: passed ? null : "permission_denied",
        metrics: {
          steps: 3,
          worktreeCount: 3,
          contaminationEvents,
          rollbackRestoredFiles: rollbackRestored,
        },
        notes: `snap=${snap.id}; head=${headAfterMerge.slice(0, 8)}`,
      };
    } catch (err) {
      return fail(started, [err instanceof Error ? err.message : String(err)]);
    } finally {
      if (root) rmSync(root, { recursive: true, force: true });
    }
  },
};

function fail(started: number, reasons: string[]): StressScenarioResult {
  return {
    scenarioId: "stress-parallel-worktree-isolation",
    name: worktreeIsolationScenario.name,
    category: "worktree_stress",
    passed: false,
    durationMs: Math.max(1, Date.now() - started),
    reasons,
    failureTaxonomy: "permission_denied",
    metrics: { steps: 0, worktreeCount: 0, contaminationEvents: -1 },
  };
}
