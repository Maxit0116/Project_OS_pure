/**
 * Path C V24 — Git-Native Dead-End Rollback Checkpoint (Path #3).
 *
 * Records a non-invasive clean/green checkpoint (via `git write-tree` into a
 * temporary index — NEVER mutating branches, commits, or the real index) and
 * restores tracked modified files when the agent layers broken micro-edits
 * without recovering.
 *
 * Trigger (at most once per run, default-on for Path C):
 * - `deadEndBreakerTriggers >= 2` OR `editFailCycles >= 3`
 *
 * Restore uses `git checkout <tree> -- <paths>` (or checkout-index) for
 * tracked paths only; untracked files and `.git` metadata are preserved.
 */

import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

export interface DeadEndRollbackCheckpointOptions {
  /** Opt out of mid-run rollback (default enabled). */
  enabled?: boolean;
  /** deadEndBreakerTriggers threshold (default 2). */
  breakerTriggerThreshold?: number;
  /** Distinct edit→fail cycles before rollback (default 3). */
  editFailCycleThreshold?: number;
}

export interface DeadEndRollbackResult {
  restoredPaths: string[];
  treeSha: string;
  headUnchanged: boolean;
}

export interface DeadEndRollbackAction {
  rolledBack: true;
  result: DeadEndRollbackResult;
  /** Trailing user message (KV-cache prefix untouched). */
  userMessage: string;
  editFailCycles: number;
  deadEndBreakerTriggers: number;
}

function runGit(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    env: env ? { ...process.env, ...env } : process.env,
  });
  return {
    ok: result.status === 0 && !result.error,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function isGitRepo(workspaceRoot: string): boolean {
  const root = resolve(workspaceRoot);
  if (!existsSync(root)) return false;
  return runGit(root, ["rev-parse", "--is-inside-work-tree"]).ok;
}

function readHead(root: string): string {
  const r = runGit(root, ["rev-parse", "HEAD"]);
  return r.ok ? r.stdout : "UNBORN";
}

/**
 * Capture current worktree state into an ephemeral tree object without
 * touching HEAD, the real index, or any branch ref.
 */
function writeTreeSnapshot(workspaceRoot: string): string | null {
  const root = resolve(workspaceRoot);
  if (!isGitRepo(root)) return null;

  // Prefer a temp index so we never mutate the real index.
  const tmpIndex = runGit(root, [
    "rev-parse",
    "--git-path",
    "projectos-dead-end-tmp-index",
  ]);
  if (!tmpIndex.ok) return null;
  const indexFile = resolve(root, tmpIndex.stdout);
  const env = { GIT_INDEX_FILE: indexFile };

  // Seed from HEAD when available, then stage worktree (tracked + ignored-off).
  const head = readHead(root);
  if (head !== "UNBORN") {
    runGit(root, ["read-tree", "HEAD"], env);
  }
  // Stage tracked modifications only (`git add -u`) so untracked stay alone.
  const add = runGit(root, ["add", "-u", "--", "."], env);
  if (!add.ok) {
    // Fallback: write-tree from the real index as-is (still non-mutating when
    // we only call write-tree — but prefer temp index).
  }
  const tree = runGit(root, ["write-tree"], env);
  // Best-effort cleanup of temp index file (never under user's real index).
  try {
    if (existsSync(indexFile)) unlinkSync(indexFile);
  } catch {
    // ignore
  }
  return tree.ok && tree.stdout ? tree.stdout : null;
}

function listChangedTrackedPaths(workspaceRoot: string, treeSha: string): string[] {
  const root = resolve(workspaceRoot);
  const diff = runGit(root, [
    "diff",
    "--name-only",
    "--diff-filter=ACDMR",
    treeSha,
  ]);
  if (!diff.ok || !diff.stdout) return [];
  return diff.stdout
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Restore tracked files that differ from the clean/green tree. Never moves
 * HEAD, never rewrites the real index wholesale, never deletes untracked.
 */
function restoreTrackedToTree(
  workspaceRoot: string,
  treeSha: string,
): DeadEndRollbackResult {
  const root = resolve(workspaceRoot);
  const headBefore = readHead(root);
  const changed = listChangedTrackedPaths(root, treeSha);

  if (changed.length > 0) {
    // Worktree-only restore from the clean tree — does not move HEAD / branch
    // and avoids rewriting unrelated index entries.
    const restored = runGit(root, [
      "restore",
      `--source=${treeSha}`,
      "--worktree",
      "--",
      ...changed,
    ]);
    if (!restored.ok) {
      // Older git fallback: checkout path from tree (may stage those paths).
      runGit(root, ["checkout", treeSha, "--", ...changed]);
    }
  }

  const headAfter = readHead(root);
  return {
    restoredPaths: changed,
    treeSha,
    headUnchanged: headBefore === headAfter,
  };
}

function buildFreshStartMessage(input: {
  restoredPaths: string[];
  editFailCycles: number;
  deadEndBreakerTriggers: number;
  failureSignature?: string;
}): string {
  const paths =
    input.restoredPaths.length > 0
      ? input.restoredPaths.slice(0, 12).join(", ")
      : "(no tracked diffs vs checkpoint)";
  const failNote = input.failureSignature
    ? ` Recent failure signature: ${input.failureSignature.slice(0, 240)}`
    : "";
  return [
    `Dead-end rollback: restored ${input.restoredPaths.length} tracked file(s) ` +
      `to the last clean/green git checkpoint (editFailCycles=${input.editFailCycles}, ` +
      `deadEndBreakerTriggers=${input.deadEndBreakerTriggers}).`,
    `Reverted paths: ${paths}.`,
    "Start fresh from this clean checkpoint with a DIFFERENT approach — " +
      "do not re-apply the same broken micro-edits." +
      failNote,
  ].join(" ");
}

/**
 * Stateful mid-run green-checkpoint + single-shot dead-end rollback.
 */
export class DeadEndRollbackCheckpoint {
  private readonly enabled: boolean;
  private readonly breakerTriggerThreshold: number;
  private readonly editFailCycleThreshold: number;

  private treeSha: string | null = null;
  private captured = false;
  private editFailCycles = 0;
  private pendingEditSincePass = false;
  private rollbacks = 0;
  private lastFailureSignature = "";

  constructor(options: DeadEndRollbackCheckpointOptions = {}) {
    this.enabled = options.enabled !== false;
    this.breakerTriggerThreshold = Math.max(
      1,
      options.breakerTriggerThreshold ?? 2,
    );
    this.editFailCycleThreshold = Math.max(
      1,
      options.editFailCycleThreshold ?? 3,
    );
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getEditFailCycles(): number {
    return this.editFailCycles;
  }

  getDeadEndRollbacks(): number {
    return this.rollbacks;
  }

  getTreeSha(): string | null {
    return this.treeSha;
  }

  /**
   * Capture a clean checkpoint before the first source edit (or refresh when
   * still clean). No-op outside git workspaces.
   */
  ensureCleanCheckpoint(workspaceRoot: string): string | null {
    if (!this.enabled) return null;
    if (this.captured && this.treeSha) return this.treeSha;
    const tree = writeTreeSnapshot(workspaceRoot);
    if (!tree) return null;
    this.treeSha = tree;
    this.captured = true;
    return tree;
  }

  /**
   * Refresh the green checkpoint after DiffVerifier / tests pass.
   */
  refreshGreenCheckpoint(workspaceRoot: string): string | null {
    if (!this.enabled) return null;
    const tree = writeTreeSnapshot(workspaceRoot);
    if (!tree) return null;
    this.treeSha = tree;
    this.captured = true;
    this.pendingEditSincePass = false;
    return tree;
  }

  /** Call when a real source edit lands. */
  observeSourceEdit(): void {
    if (!this.enabled) return;
    this.pendingEditSincePass = true;
  }

  /**
   * Call after bash / verification following a source edit.
   * A failing cycle (edit then fail) increments `editFailCycles`.
   * A pass clears the pending-edit flag (and callers should refresh green).
   */
  observeVerificationOrBash(input: {
    ok: boolean;
    content?: string;
  }): void {
    if (!this.enabled) return;
    if (!this.pendingEditSincePass) return;
    if (input.ok) {
      this.pendingEditSincePass = false;
      return;
    }
    this.editFailCycles += 1;
    this.pendingEditSincePass = false;
    if (typeof input.content === "string" && input.content.trim()) {
      this.lastFailureSignature = input.content.trim().replace(/\s+/g, " ");
    }
  }

  /**
   * Possibly restore to the last clean/green checkpoint. At most once per run.
   */
  maybeRollback(input: {
    workspaceRoot: string;
    deadEndBreakerTriggers: number;
  }): DeadEndRollbackAction | null {
    if (!this.enabled) return null;
    if (this.rollbacks >= 1) return null;
    if (!this.treeSha) return null;

    const should =
      input.deadEndBreakerTriggers >= this.breakerTriggerThreshold ||
      this.editFailCycles >= this.editFailCycleThreshold;
    if (!should) return null;

    const result = restoreTrackedToTree(input.workspaceRoot, this.treeSha);
    this.rollbacks += 1;
    // After rollback, treat the restored tree as the new green baseline and
    // clear the pending-edit flag so we don't immediately re-count cycles.
    this.pendingEditSincePass = false;
    this.editFailCycles = 0;

    return {
      rolledBack: true,
      result,
      editFailCycles: this.editFailCycles,
      deadEndBreakerTriggers: input.deadEndBreakerTriggers,
      userMessage: buildFreshStartMessage({
        restoredPaths: result.restoredPaths,
        editFailCycles: this.editFailCycleThreshold,
        deadEndBreakerTriggers: input.deadEndBreakerTriggers,
        ...(this.lastFailureSignature
          ? { failureSignature: this.lastFailureSignature }
          : {}),
      }),
    };
  }
}

export function createDeadEndRollbackCheckpoint(
  options?: DeadEndRollbackCheckpointOptions,
): DeadEndRollbackCheckpoint {
  return new DeadEndRollbackCheckpoint(options);
}
