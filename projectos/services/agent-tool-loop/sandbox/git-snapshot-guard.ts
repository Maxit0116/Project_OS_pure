/**
 * Canonical GitSnapshotGuard — pre-edit snapshot + rollback helper.
 *
 * V7-1: single source of truth over `git-snapshot.ts`.
 * `durability/git-snapshot-guard` re-exports from here.
 */

import {
  captureGitSnapshot,
  diffSinceSnapshot,
  getGitSnapshot,
  GitSnapshotError,
  rollbackToSnapshot,
  type GitSnapshot,
  type RollbackResult,
  type SnapshotDiff,
} from "./git-snapshot.js";

export interface GitSnapshotGuardOptions {
  workspaceRoot: string;
  snapshotId?: string;
  message?: string;
}

/**
 * Optional per-run git snapshot guard. Captures a shadow snapshot before edits
 * and can roll back a failed coding run without moving HEAD / real index.
 */
export class GitSnapshotGuard {
  private readonly workspaceRoot: string;
  private readonly preferredId?: string;
  private readonly message?: string;
  private snapshot: GitSnapshot | null = null;

  constructor(options: GitSnapshotGuardOptions) {
    this.workspaceRoot = options.workspaceRoot;
    if (options.snapshotId !== undefined) this.preferredId = options.snapshotId;
    if (options.message !== undefined) this.message = options.message;
  }

  getSnapshot(): GitSnapshot | null {
    return this.snapshot;
  }

  /**
   * Capture a pre-edit snapshot. Returns null when the workspace is not a git
   * repo (guard stays inert so non-git eval fixtures keep working).
   */
  capture(): GitSnapshot | null {
    try {
      this.snapshot = captureGitSnapshot(this.workspaceRoot, {
        ...(this.preferredId ? { id: this.preferredId } : {}),
        ...(this.message ? { message: this.message } : {}),
      });
      return this.snapshot;
    } catch (error) {
      if (
        error instanceof GitSnapshotError &&
        error.code === "not_a_git_repo"
      ) {
        return null;
      }
      throw error;
    }
  }

  attachExisting(snapshot: GitSnapshot): void {
    this.snapshot = snapshot;
  }

  load(snapshotId: string): GitSnapshot {
    this.snapshot = getGitSnapshot(this.workspaceRoot, snapshotId);
    return this.snapshot;
  }

  diff(): SnapshotDiff | null {
    if (!this.snapshot) return null;
    return diffSinceSnapshot(this.workspaceRoot, this.snapshot.id);
  }

  rollback(): RollbackResult {
    if (!this.snapshot) {
      throw new GitSnapshotError(
        "snapshot_not_found",
        "GitSnapshotGuard has no captured snapshot to roll back",
      );
    }
    return rollbackToSnapshot(this.workspaceRoot, this.snapshot.id);
  }

  /**
   * Roll back when a run failed and a snapshot exists. Returns null when there
   * is nothing to roll back.
   */
  rollbackIfNeeded(shouldRollback: boolean): RollbackResult | null {
    if (!shouldRollback || !this.snapshot) return null;
    return this.rollback();
  }
}

export function createGitSnapshotGuard(
  options: GitSnapshotGuardOptions,
): GitSnapshotGuard {
  return new GitSnapshotGuard(options);
}
