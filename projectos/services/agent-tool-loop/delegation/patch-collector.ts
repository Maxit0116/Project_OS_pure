/**
 * Collect unified diffs / changed-file lists from coding sub-agent worktrees
 * and detect cross-child file-overlap conflicts before merge-back.
 */

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import {
  commitOwnedChanges,
  pathOwnedBySandbox,
  type WorktreeSandbox,
} from "../sandbox/worktree-manager.js";

export class PatchCollectorError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PatchCollectorError";
    this.code = code;
  }
}

function runGit(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.error) {
    throw new PatchCollectorError("git_failed", result.error.message);
  }
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || "git command failed").trim();
    throw new PatchCollectorError("git_failed", message);
  }
  return (result.stdout ?? "").trim();
}

export interface CollectedChildPatch {
  worktreeId: string;
  baseCommit: string;
  tipCommit: string | null;
  changedFiles: string[];
  /** Unified diff (may be empty when clean). */
  patch: string;
  /** Staged/owned files that fell outside the ownership fence. */
  unownedChanges: string[];
}

/**
 * Commit owned changes inside the sandbox (if dirty) and collect the unified
 * diff + changed file list relative to the sandbox base commit.
 */
export function collectChildPatch(
  workspaceRoot: string,
  sandbox: WorktreeSandbox,
  commitMessage = "sub-agent patch snapshot",
): CollectedChildPatch {
  const root = resolve(workspaceRoot);
  const tip = commitOwnedChanges(root, sandbox.id, commitMessage);
  const tipCommit = tip ?? runGit(sandbox.path, ["rev-parse", "HEAD"]);

  const nameOnly = runGit(sandbox.path, [
    "diff",
    "--name-only",
    sandbox.baseCommit,
    tipCommit,
  ]);
  const allChanged = nameOnly
    ? nameOnly
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .sort()
    : [];

  const unownedChanges = allChanged.filter(
    (file) => !pathOwnedBySandbox(sandbox, file),
  );
  const changedFiles = allChanged.filter((file) =>
    pathOwnedBySandbox(sandbox, file),
  );

  const patch =
    changedFiles.length === 0
      ? ""
      : runGit(sandbox.path, [
          "diff",
          "--binary",
          "--no-renames",
          sandbox.baseCommit,
          tipCommit,
          "--",
          ...sandbox.ownedPaths,
        ]);

  return {
    worktreeId: sandbox.id,
    baseCommit: sandbox.baseCommit,
    tipCommit,
    changedFiles,
    patch,
    unownedChanges,
  };
}

/**
 * Detect files claimed by more than one coding child. Returns the set of
 * overlapping paths (empty when the batch is conflict-free).
 */
export function detectFileOverlapConflicts(
  batches: ReadonlyArray<{ id: string; changedFiles: readonly string[] }>,
): { conflictFiles: string[]; conflictingTaskIds: string[] } {
  const owners = new Map<string, string[]>();
  for (const batch of batches) {
    for (const file of batch.changedFiles) {
      const list = owners.get(file) ?? [];
      list.push(batch.id);
      owners.set(file, list);
    }
  }

  const conflictFiles: string[] = [];
  const conflictingTaskIds = new Set<string>();
  for (const [file, taskIds] of owners) {
    const unique = [...new Set(taskIds)];
    if (unique.length > 1) {
      conflictFiles.push(file);
      for (const id of unique) conflictingTaskIds.add(id);
    }
  }

  return {
    conflictFiles: conflictFiles.sort(),
    conflictingTaskIds: [...conflictingTaskIds].sort(),
  };
}
