/**
 * AG-11: Per-run lightweight shadow git snapshot + 1-click rollback.
 *
 * Captures tracked edits and untracked files into a shadow commit/ref using a
 * temporary `GIT_INDEX_FILE`, so the user's real index and branch HEAD are never
 * disturbed. Metadata lives under `.git/projectos-atl-snapshots/` (inside .git).
 */

import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

const REF_PREFIX = "refs/projectos/atl-snapshots/";
const META_DIR = "projectos-atl-snapshots";

export interface GitSnapshot {
  id: string;
  commitSha: string;
  createdAt: string;
  workspaceRoot: string;
  /** HEAD commit at capture time (unchanged by snapshot). */
  headAtCapture: string;
  message: string;
  /** Hex fingerprint of the real index file at capture (for integrity checks). */
  indexFingerprint: string;
}

export interface SnapshotDiff {
  snapshotId: string;
  patch: string;
  changedFiles: string[];
  addedFiles: string[];
  deletedFiles: string[];
  /** True when the worktree matches the snapshot tree exactly. */
  clean: boolean;
}

export interface RollbackResult {
  snapshotId: string;
  restoredFiles: string[];
  removedFiles: string[];
  /** Confirms HEAD was not moved. */
  headUnchanged: boolean;
  /** Confirms the real index file bytes were not modified. */
  indexUnchanged: boolean;
}

export class GitSnapshotError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "GitSnapshotError";
    this.code = code;
  }
}

function runGit(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    env: env ? { ...process.env, ...env } : process.env,
  });
  if (result.error) {
    throw new GitSnapshotError("git_failed", result.error.message);
  }
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || "git command failed").trim();
    throw new GitSnapshotError("git_failed", message);
  }
  return (result.stdout ?? "").trim();
}

function gitOk(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): boolean {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    env: env ? { ...process.env, ...env } : process.env,
  });
  return result.status === 0;
}

function ensureGitRepo(workspaceRoot: string): string {
  const root = resolve(workspaceRoot);
  if (!gitOk(root, ["rev-parse", "--is-inside-work-tree"])) {
    throw new GitSnapshotError(
      "not_a_git_repo",
      `Workspace is not a git repository: ${root}`,
    );
  }
  return root;
}

function gitDir(root: string): string {
  return runGit(root, ["rev-parse", "--git-dir"]);
}

function absoluteGitDir(root: string): string {
  const dir = gitDir(root);
  return resolve(root, dir);
}

function metaDir(root: string): string {
  const dir = join(absoluteGitDir(root), META_DIR);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function metaPath(root: string, id: string): string {
  return join(metaDir(root), `${id}.json`);
}

function refName(id: string): string {
  return `${REF_PREFIX}${id}`;
}

function newSnapshotId(): string {
  return `snap_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
}

function fingerprintFile(path: string): string {
  if (!existsSync(path)) return "missing";
  const hash = createHash("sha256");
  hash.update(readFileSync(path));
  return hash.digest("hex");
}

function realIndexPath(root: string): string {
  const dir = absoluteGitDir(root);
  // Worktrees use .git as a file; GIT_INDEX_FILE still defaults to $GIT_DIR/index.
  return join(dir, "index");
}

function readHead(root: string): string {
  if (!gitOk(root, ["rev-parse", "--verify", "HEAD"])) {
    return "UNBORN";
  }
  return runGit(root, ["rev-parse", "HEAD"]);
}

function listTreeFiles(root: string, treeIsh: string): string[] {
  const out = runGit(root, ["ls-tree", "-r", "--name-only", "-z", treeIsh]);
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
        // lstat: include symlinks without following (node-compat stub + real fs).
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

function withTempIndex<T>(_root: string, fn: (indexFile: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "atl-snap-idx-"));
  const indexFile = join(dir, "index");
  try {
    return fn(indexFile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Capture a shadow snapshot of the current worktree (tracked + untracked,
 * honoring .gitignore) without mutating the real index or HEAD.
 */
export function captureGitSnapshot(
  workspaceRoot: string,
  options: { id?: string; message?: string } = {},
): GitSnapshot {
  const root = ensureGitRepo(workspaceRoot);
  const id = options.id ?? newSnapshotId();
  if (!/^[a-zA-Z0-9._-]+$/u.test(id)) {
    throw new GitSnapshotError("invalid_id", `Invalid snapshot id: ${id}`);
  }
  if (existsSync(metaPath(root, id))) {
    throw new GitSnapshotError(
      "snapshot_exists",
      `Snapshot '${id}' already exists`,
    );
  }

  const headAtCapture = readHead(root);
  const indexPath = realIndexPath(root);
  const indexFingerprint = fingerprintFile(indexPath);
  const message =
    options.message ?? `agent-tool-loop snapshot ${id}`;

  const commitSha = withTempIndex(root, (indexFile) => {
    const env = { GIT_INDEX_FILE: indexFile };
    if (headAtCapture !== "UNBORN") {
      runGit(root, ["read-tree", "HEAD"], env);
    }
    // Stage tracked modifications + untracked (respecting ignore) into the shadow index only.
    runGit(root, ["add", "-A", "--", "."], env);
    const tree = runGit(root, ["write-tree"], env);
    const commitArgs =
      headAtCapture === "UNBORN"
        ? ["commit-tree", tree, "-m", message]
        : ["commit-tree", tree, "-p", headAtCapture, "-m", message];
    return runGit(root, commitArgs);
  });

  // Confirm we did not disturb the real index or HEAD.
  if (fingerprintFile(indexPath) !== indexFingerprint) {
    throw new GitSnapshotError(
      "index_mutated",
      "Snapshot capture unexpectedly mutated the real git index",
    );
  }
  if (readHead(root) !== headAtCapture) {
    throw new GitSnapshotError(
      "head_mutated",
      "Snapshot capture unexpectedly moved HEAD",
    );
  }

  runGit(root, ["update-ref", refName(id), commitSha]);

  const snapshot: GitSnapshot = {
    id,
    commitSha,
    createdAt: new Date().toISOString(),
    workspaceRoot: root,
    headAtCapture,
    message,
    indexFingerprint,
  };
  writeFileSync(metaPath(root, id), `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  return snapshot;
}

export function getGitSnapshot(
  workspaceRoot: string,
  snapshotId: string,
): GitSnapshot {
  const root = ensureGitRepo(workspaceRoot);
  const path = metaPath(root, snapshotId);
  if (!existsSync(path)) {
    throw new GitSnapshotError(
      "snapshot_not_found",
      `Snapshot '${snapshotId}' not found`,
    );
  }
  return JSON.parse(readFileSync(path, "utf8")) as GitSnapshot;
}

export function listGitSnapshots(workspaceRoot: string): GitSnapshot[] {
  const root = ensureGitRepo(workspaceRoot);
  const dir = metaDir(root);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const raw = readFileSync(join(dir, name), "utf8");
      return JSON.parse(raw) as GitSnapshot;
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Unified diff + file lists for everything that changed in the worktree since
 * the shadow snapshot (including untracked additions / deletions).
 */
export function diffSinceSnapshot(
  workspaceRoot: string,
  snapshotId: string,
): SnapshotDiff {
  const root = ensureGitRepo(workspaceRoot);
  const snapshot = getGitSnapshot(root, snapshotId);

  const currentSha = withTempIndex(root, (indexFile) => {
    const env = { GIT_INDEX_FILE: indexFile };
    if (snapshot.headAtCapture !== "UNBORN" && gitOk(root, ["rev-parse", "--verify", "HEAD"])) {
      runGit(root, ["read-tree", "HEAD"], env);
    }
    runGit(root, ["add", "-A", "--", "."], env);
    const tree = runGit(root, ["write-tree"], env);
    return runGit(root, ["commit-tree", tree, "-m", `diff-probe ${snapshotId}`]);
  });

  const patch = runGit(root, [
    "diff",
    "--no-color",
    "--find-renames",
    snapshot.commitSha,
    currentSha,
  ]);

  const nameStatus = runGit(root, [
    "diff",
    "--name-status",
    "--find-renames",
    "-z",
    snapshot.commitSha,
    currentSha,
  ]);

  const addedFiles: string[] = [];
  const deletedFiles: string[] = [];
  const changedFiles: string[] = [];

  if (nameStatus) {
    const parts = nameStatus.split("\0").filter(Boolean);
    for (let i = 0; i < parts.length; ) {
      const status = parts[i] ?? "";
      const code = status[0] ?? "";
      if (code === "R" || code === "C") {
        const from = parts[i + 1] ?? "";
        const to = parts[i + 2] ?? "";
        deletedFiles.push(from);
        addedFiles.push(to);
        changedFiles.push(from, to);
        i += 3;
        continue;
      }
      const file = parts[i + 1] ?? "";
      if (code === "A") addedFiles.push(file);
      else if (code === "D") deletedFiles.push(file);
      changedFiles.push(file);
      i += 2;
    }
  }

  const uniqueChanged = [...new Set(changedFiles)].sort();
  return {
    snapshotId,
    patch,
    changedFiles: uniqueChanged,
    addedFiles: [...new Set(addedFiles)].sort(),
    deletedFiles: [...new Set(deletedFiles)].sort(),
    clean: uniqueChanged.length === 0 && patch.length === 0,
  };
}

/**
 * Restore the worktree to match the shadow snapshot 100%, without moving HEAD
 * or rewriting the real index.
 */
export function rollbackToSnapshot(
  workspaceRoot: string,
  snapshotId: string,
): RollbackResult {
  const root = ensureGitRepo(workspaceRoot);
  const snapshot = getGitSnapshot(root, snapshotId);
  const headBefore = readHead(root);
  const indexPath = realIndexPath(root);
  const indexBefore = fingerprintFile(indexPath);

  const snapshotFiles = new Set(listTreeFiles(root, snapshot.commitSha));
  const beforeFiles = new Set(walkWorktreeFiles(root));

  const restoredFiles: string[] = [];
  const removedFiles: string[] = [];

  withTempIndex(root, (indexFile) => {
    const env = { GIT_INDEX_FILE: indexFile };
    runGit(root, ["read-tree", snapshot.commitSha], env);
    // Force-write every blob from the shadow tree into the worktree only.
    runGit(root, ["checkout-index", "-a", "-f"], env);
  });

  for (const file of snapshotFiles) {
    restoredFiles.push(file);
  }

  // Delete worktree files that are not part of the snapshot tree.
  for (const file of beforeFiles) {
    if (snapshotFiles.has(file)) continue;
    const abs = join(root, file);
    if (!existsSync(abs)) continue;
    // Never touch anything under .git (walk already skips it).
    try {
      unlinkSync(abs);
      removedFiles.push(file);
      // Best-effort: remove empty parent dirs created by the agent.
      let parent = dirname(abs);
      while (parent.startsWith(root + sep) && parent !== root) {
        try {
          const entries = readdirSync(parent);
          if (entries.length > 0) break;
          rmSync(parent, { recursive: false, force: true });
          parent = dirname(parent);
        } catch {
          break;
        }
      }
    } catch {
      /* ignore busy / permission — still attempt the rest */
    }
  }

  const headUnchanged = readHead(root) === headBefore;
  const indexUnchanged = fingerprintFile(indexPath) === indexBefore;

  if (!headUnchanged) {
    throw new GitSnapshotError(
      "head_mutated",
      "Rollback unexpectedly moved HEAD",
    );
  }
  if (!indexUnchanged) {
    throw new GitSnapshotError(
      "index_mutated",
      "Rollback unexpectedly mutated the real git index",
    );
  }

  // Verify cleanliness against the snapshot tree.
  const probe = diffSinceSnapshot(root, snapshotId);
  if (!probe.clean) {
    throw new GitSnapshotError(
      "rollback_incomplete",
      `Rollback left residual changes: ${probe.changedFiles.join(", ")}`,
    );
  }

  return {
    snapshotId,
    restoredFiles: restoredFiles.sort(),
    removedFiles: removedFiles.sort(),
    headUnchanged,
    indexUnchanged,
  };
}

/** Drop snapshot metadata + ref (does not change the worktree). */
export function discardGitSnapshot(
  workspaceRoot: string,
  snapshotId: string,
): void {
  const root = ensureGitRepo(workspaceRoot);
  const path = metaPath(root, snapshotId);
  if (!existsSync(path)) {
    throw new GitSnapshotError(
      "snapshot_not_found",
      `Snapshot '${snapshotId}' not found`,
    );
  }
  unlinkSync(path);
  // delete may fail if ref missing; ignore
  spawnSync("git", ["update-ref", "-d", refName(snapshotId)], {
    cwd: root,
    encoding: "utf8",
  });
}
