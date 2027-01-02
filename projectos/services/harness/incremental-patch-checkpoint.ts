/**
 * Milestone X9-D — Git-Native Incremental Patch Checkpoint Manager.
 *
 * Lightweight named checkpoints for risky multi-file edits / post-verify
 * save points. Snapshots are stored as dangling tree objects (and optional
 * `refs/projectos/checkpoints/<id>` tips) via `git stash create` + temp-index
 * `write-tree`. Never creates commits on the user's branch, never updates
 * remotes, and never leaves entries in `git stash list`.
 *
 * Public surface:
 *   saveCheckpoint(label, metadata?)
 *   listCheckpoints()
 *   restoreCheckpoint(id)
 *   diffSinceCheckpoint(id)
 *   cleanup() — idempotent; drops refs + in-memory state
 */

import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  rmdirSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const INCREMENTAL_CHECKPOINT_REF_PREFIX =
  "refs/projectos/checkpoints/" as const;

export interface PatchCheckpointMetadata {
  reason?: string;
  turn?: number;
  verificationPassed?: boolean;
  trigger?: "pre_risky_edit" | "post_verify_pass" | "manual" | string;
  [key: string]: unknown;
}

export interface PatchCheckpointRecord {
  id: string;
  label: string;
  /** Full tree SHA of the captured worktree (includes untracked files). */
  treeSha: string;
  /** Optional dangling commit-ish from `git stash create` (not in stash list). */
  stashCommitSha?: string;
  /** Local-only ref tip; never pushed. */
  refName: string;
  createdAt: string;
  metadata: PatchCheckpointMetadata;
  /** Porcelain-changed paths at save time. */
  changedFilesAtSave: string[];
}

export interface RestorePatchCheckpointResult {
  id: string;
  treeSha: string;
  restoredFiles: string[];
  removedFiles: string[];
  removedEmptyDirs: string[];
  /** Confirms HEAD was not moved. */
  headUnchanged: boolean;
  /** Confirms branch tip (symbolic-ref) was not rewritten. */
  branchUnchanged: boolean;
}

export interface DiffSinceCheckpointResult {
  id: string;
  treeSha: string;
  baseRefOrHead: string;
  unifiedDiff: string;
  changedFiles: string[];
  additions: number;
  deletions: number;
}

export class IncrementalPatchCheckpointError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "IncrementalPatchCheckpointError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Git helpers
// ---------------------------------------------------------------------------

function runGit(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): { ok: boolean; stdout: string; stderr: string; status: number | null } {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    env: env ? { ...process.env, ...env } : process.env,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
    status: result.status,
  };
}

function requireGit(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): string {
  const result = runGit(cwd, args, env);
  if (!result.ok) {
    throw new IncrementalPatchCheckpointError(
      "git_failed",
      result.stderr || result.stdout || `git ${args.join(" ")} failed`,
    );
  }
  return result.stdout;
}

function ensureGitRepo(workspaceRoot: string): string {
  const root = resolve(workspaceRoot);
  const check = runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!check.ok || check.stdout !== "true") {
    throw new IncrementalPatchCheckpointError(
      "not_a_git_repo",
      `Workspace is not a git repository: ${root}`,
    );
  }
  return root;
}

function readHead(root: string): string {
  const result = runGit(root, ["rev-parse", "HEAD"]);
  return result.ok ? result.stdout : "UNBORN";
}

function readBranchTip(root: string): string {
  const symbolic = runGit(root, ["symbolic-ref", "-q", "HEAD"]);
  if (symbolic.ok && symbolic.stdout) return symbolic.stdout;
  return readHead(root);
}

function listTreeFiles(root: string, treeIsh: string): string[] {
  const out = requireGit(root, ["ls-tree", "-r", "--name-only", "-z", treeIsh]);
  if (!out) return [];
  return out.split("\0").filter(Boolean);
}

function walkWorktreeFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (absDir: string): void => {
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const abs = join(absDir, entry.name);
      let stats;
      try {
        stats = lstatSync(abs);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        visit(abs);
        continue;
      }
      if (stats.isFile() || stats.isSymbolicLink()) {
        out.push(relative(root, abs).replace(/\\/gu, "/"));
      }
    }
  };
  visit(root);
  return out.sort();
}

function withTempIndex<T>(fn: (indexFile: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "pos-x9d-ckpt-"));
  const indexFile = join(dir, "index");
  try {
    return fn(indexFile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function listChangedFilesPorcelain(root: string): string[] {
  const status = runGit(root, ["status", "--porcelain", "-uall"]);
  if (!status.ok || !status.stdout) return [];
  const files: string[] = [];
  for (const line of status.stdout.split("\n")) {
    if (!line.trim()) continue;
    const rest = line.slice(3);
    if (rest.includes(" -> ")) {
      const parts = rest.split(" -> ");
      const to = parts[parts.length - 1]?.trim();
      if (to) files.push(to.replace(/\\/gu, "/").replace(/^"|"$/gu, ""));
    } else {
      files.push(rest.trim().replace(/\\/gu, "/").replace(/^"|"$/gu, ""));
    }
  }
  return [...new Set(files)].sort();
}

/**
 * Capture a full worktree tree SHA without polluting stash list or branch
 * history. Prefers `git stash create` for a dangling commit-ish, and always
 * writes a shadow-index tree so untracked files are included.
 */
function captureTreeSnapshot(root: string): {
  treeSha: string;
  stashCommitSha?: string;
} {
  let stashCommitSha: string | undefined;
  const stash = runGit(root, ["stash", "create"]);
  if (stash.ok && stash.stdout) {
    stashCommitSha = stash.stdout;
  }

  const treeSha = withTempIndex((indexFile) => {
    const env = { GIT_INDEX_FILE: indexFile };
    const head = readHead(root);
    if (head !== "UNBORN") {
      runGit(root, ["read-tree", "HEAD"], env);
    }
    // Stage tracked + untracked into the shadow index only (respects gitignore).
    requireGit(root, ["add", "-A", "--", "."], env);
    return requireGit(root, ["write-tree"], env);
  });

  return { treeSha, ...(stashCommitSha ? { stashCommitSha } : {}) };
}

function removeEmptyDirsUpward(
  root: string,
  relativeFilePath: string,
  removedDirs: string[],
): void {
  let dir = dirname(relativeFilePath);
  while (dir && dir !== "." && dir !== "/") {
    const abs = join(root, dir);
    if (!existsSync(abs)) {
      dir = dirname(dir);
      continue;
    }
    try {
      const entries = readdirSync(abs);
      if (entries.length > 0) break;
      rmdirSync(abs);
      removedDirs.push(dir.replace(/\\/gu, "/"));
    } catch {
      break;
    }
    dir = dirname(dir);
  }
}

/**
 * Restore worktree to a tree SHA without moving HEAD or rewriting the real
 * index. Uses a temporary `GIT_INDEX_FILE` + `checkout-index`, then deletes
 * files (and empty nested directories) absent from the checkpoint tree.
 */
function restoreWorktreeToTree(
  root: string,
  treeSha: string,
): {
  restoredFiles: string[];
  removedFiles: string[];
  removedEmptyDirs: string[];
} {
  const snapshotFiles = new Set(listTreeFiles(root, treeSha));
  const beforeFiles = walkWorktreeFiles(root);

  withTempIndex((indexFile) => {
    const env = { GIT_INDEX_FILE: indexFile };
    requireGit(root, ["read-tree", treeSha], env);
    requireGit(root, ["checkout-index", "-a", "-f"], env);
  });

  const restoredFiles = [...snapshotFiles].sort();
  const removedFiles: string[] = [];
  const removedEmptyDirs: string[] = [];

  const candidates = new Set([...beforeFiles, ...walkWorktreeFiles(root)]);
  for (const rel of candidates) {
    if (snapshotFiles.has(rel)) continue;
    const abs = join(root, rel);
    try {
      unlinkSync(abs);
      removedFiles.push(rel);
      removeEmptyDirsUpward(root, rel, removedEmptyDirs);
    } catch {
      // ignore missing / already-removed
    }
  }

  return {
    restoredFiles,
    removedFiles: [...new Set(removedFiles)].sort(),
    removedEmptyDirs: [...new Set(removedEmptyDirs)].sort(),
  };
}

function newCheckpointId(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 32);
  const stamp = Date.now().toString(36);
  const rand = randomBytes(3).toString("hex");
  return `ckpt_${slug || "patch"}_${stamp}_${rand}`;
}

function countDiffStats(unifiedDiff: string): {
  additions: number;
  deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  for (const line of unifiedDiff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) additions += 1;
    else if (line.startsWith("-")) deletions += 1;
  }
  return { additions, deletions };
}

function writeLocalCheckpointRef(
  root: string,
  refName: string,
  treeSha: string,
): void {
  // Point a local-only ref at the tree object. Trees are valid peel targets
  // for `git update-ref` when we store the raw tree SHA as the object.
  // Prefer a lightweight commit-ish via stash-create tip when available so
  // `git log` on the ref is meaningful; callers may pass treeSha alone.
  requireGit(root, ["update-ref", refName, treeSha]);
}

function deleteLocalCheckpointRef(root: string, refName: string): void {
  runGit(root, ["update-ref", "-d", refName]);
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

export interface IncrementalPatchCheckpointManagerOptions {
  workspaceRoot: string;
  /**
   * Persist checkpoint tips under `refs/projectos/checkpoints/*` (local only).
   * Default true. Disable for fully dangling-object mode.
   */
  persistRefs?: boolean;
}

/**
 * Git-native incremental patch checkpoint manager. Safe for agent worktrees:
 * no branch pollution, no remote side effects, idempotent cleanup.
 */
export class IncrementalPatchCheckpointManager {
  private readonly root: string;
  private readonly persistRefs: boolean;
  private readonly byId = new Map<string, PatchCheckpointRecord>();
  private readonly order: string[] = [];
  private cleaned = false;

  constructor(options: IncrementalPatchCheckpointManagerOptions) {
    this.root = ensureGitRepo(options.workspaceRoot);
    this.persistRefs = options.persistRefs !== false;
  }

  get workspaceRoot(): string {
    return this.root;
  }

  /**
   * Create a lightweight named checkpoint. Call before risky multi-file edits
   * or after each passing verification run.
   */
  saveCheckpoint(
    label: string,
    metadata: PatchCheckpointMetadata = {},
  ): PatchCheckpointRecord {
    const trimmedLabel = (label ?? "").trim();
    if (!trimmedLabel) {
      throw new IncrementalPatchCheckpointError(
        "invalid_label",
        "Checkpoint label must be a non-empty string",
      );
    }

    const headBefore = readHead(this.root);
    const branchBefore = readBranchTip(this.root);
    const stashListBefore = runGit(this.root, ["stash", "list"]).stdout;
    const logBefore = runGit(this.root, ["log", "--oneline", "-5"]).stdout;
    const changedFilesAtSave = listChangedFilesPorcelain(this.root);
    const snap = captureTreeSnapshot(this.root);

    const headAfter = readHead(this.root);
    const branchAfter = readBranchTip(this.root);
    if (headBefore !== headAfter || branchBefore !== branchAfter) {
      throw new IncrementalPatchCheckpointError(
        "head_mutated",
        "Checkpoint capture unexpectedly moved HEAD / branch tip",
      );
    }

    const stashListAfter = runGit(this.root, ["stash", "list"]).stdout;
    if (stashListAfter !== stashListBefore) {
      throw new IncrementalPatchCheckpointError(
        "stash_polluted",
        "Checkpoint capture unexpectedly mutated git stash list",
      );
    }
    const logAfter = runGit(this.root, ["log", "--oneline", "-5"]).stdout;
    if (logAfter !== logBefore) {
      throw new IncrementalPatchCheckpointError(
        "log_polluted",
        "Checkpoint capture unexpectedly mutated git log",
      );
    }

    const id = newCheckpointId(trimmedLabel);
    const refName = `${INCREMENTAL_CHECKPOINT_REF_PREFIX}${id}`;

    if (this.persistRefs) {
      // Store a commit object when stash-create produced one; otherwise a
      // synthetic commit via commit-tree so the ref peels cleanly.
      let tipSha = snap.stashCommitSha;
      if (!tipSha) {
        tipSha = requireGit(this.root, [
          "commit-tree",
          snap.treeSha,
          "-m",
          `projectos-checkpoint ${id}: ${trimmedLabel}`,
        ]);
      }
      writeLocalCheckpointRef(this.root, refName, tipSha);
    }

    const record: PatchCheckpointRecord = {
      id,
      label: trimmedLabel,
      treeSha: snap.treeSha,
      ...(snap.stashCommitSha ? { stashCommitSha: snap.stashCommitSha } : {}),
      refName,
      createdAt: new Date().toISOString(),
      metadata: { ...metadata },
      changedFilesAtSave,
    };
    this.byId.set(id, record);
    this.order.push(id);
    this.cleaned = false;
    return record;
  }

  listCheckpoints(): readonly PatchCheckpointRecord[] {
    return this.order
      .map((id) => this.byId.get(id))
      .filter((r): r is PatchCheckpointRecord => r !== undefined);
  }

  getCheckpoint(id: string): PatchCheckpointRecord | undefined {
    return this.byId.get(id);
  }

  /**
   * Restore the working tree to the named checkpoint without touching branch
   * history. Removes files and empty nested directories that did not exist at
   * the checkpoint.
   */
  restoreCheckpoint(id: string): RestorePatchCheckpointResult {
    const record = this.byId.get(id);
    if (!record) {
      throw new IncrementalPatchCheckpointError(
        "not_found",
        `Checkpoint '${id}' not found`,
      );
    }
    const headBefore = readHead(this.root);
    const branchBefore = readBranchTip(this.root);
    const { restoredFiles, removedFiles, removedEmptyDirs } =
      restoreWorktreeToTree(this.root, record.treeSha);
    const headAfter = readHead(this.root);
    const branchAfter = readBranchTip(this.root);
    return {
      id,
      treeSha: record.treeSha,
      restoredFiles,
      removedFiles,
      removedEmptyDirs,
      headUnchanged: headBefore === headAfter,
      branchUnchanged: branchBefore === branchAfter,
    };
  }

  /**
   * Unified diff of the current worktree since the named checkpoint tree
   * (includes untracked files via a shadow-index capture of "now").
   */
  diffSinceCheckpoint(id: string): DiffSinceCheckpointResult {
    const record = this.byId.get(id);
    if (!record) {
      throw new IncrementalPatchCheckpointError(
        "not_found",
        `Checkpoint '${id}' not found`,
      );
    }

    const now = captureTreeSnapshot(this.root);
    const unifiedDiff = requireGit(this.root, [
      "diff",
      "--no-color",
      "--find-renames",
      record.treeSha,
      now.treeSha,
    ]);
    const nameOnly = requireGit(this.root, [
      "diff",
      "--name-only",
      "--find-renames",
      record.treeSha,
      now.treeSha,
    ]);
    const changedFiles = nameOnly
      ? nameOnly
          .split("\n")
          .map((p) => p.trim())
          .filter(Boolean)
          .sort()
      : [];
    const { additions, deletions } = countDiffStats(unifiedDiff);

    return {
      id,
      treeSha: record.treeSha,
      baseRefOrHead: now.treeSha,
      unifiedDiff,
      changedFiles,
      additions,
      deletions,
    };
  }

  /**
   * Idempotent cleanup: delete local checkpoint refs and clear in-memory
   * records. Safe to call multiple times. Does not touch remotes or HEAD.
   */
  cleanup(): { removedRefs: string[]; alreadyClean: boolean } {
    if (this.cleaned && this.byId.size === 0 && this.order.length === 0) {
      return { removedRefs: [], alreadyClean: true };
    }
    const removedRefs: string[] = [];
    for (const record of this.byId.values()) {
      if (this.persistRefs) {
        deleteLocalCheckpointRef(this.root, record.refName);
        removedRefs.push(record.refName);
      }
    }
    // Also sweep any leftover refs under the namespace (idempotent).
    const listed = runGit(this.root, [
      "for-each-ref",
      "--format=%(refname)",
      INCREMENTAL_CHECKPOINT_REF_PREFIX,
    ]);
    if (listed.ok && listed.stdout) {
      for (const refName of listed.stdout.split("\n").filter(Boolean)) {
        deleteLocalCheckpointRef(this.root, refName);
        if (!removedRefs.includes(refName)) removedRefs.push(refName);
      }
    }
    this.byId.clear();
    this.order.length = 0;
    this.cleaned = true;
    return { removedRefs, alreadyClean: false };
  }
}

export function createIncrementalPatchCheckpointManager(
  workspaceRoot: string,
  options?: Omit<IncrementalPatchCheckpointManagerOptions, "workspaceRoot">,
): IncrementalPatchCheckpointManager {
  return new IncrementalPatchCheckpointManager({
    workspaceRoot,
    ...options,
  });
}
