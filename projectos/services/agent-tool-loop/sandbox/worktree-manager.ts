/**
 * AG-09: Isolated temporary git worktrees for parallel coding sub-agents.
 *
 * Each sandbox declares a file-ownership boundary (`ownedPaths`). Overlapping
 * ownership across active sandboxes is rejected so two sub-agents never silently
 * overwrite each other. Merge-back is ownership-scoped with conflict detection
 * and guaranteed cleanup/pruning.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

import {
  normalizeWorkspaceRelative,
  pathWithinAllowed,
} from "../path-safety.js";

const MANIFEST_FILE = ".projectos/agent-tool-loop/worktrees.json";
const WORKTREE_DIR = ".projectos/agent-tool-loop/worktrees";

export type WorktreeSandboxStatus =
  | "active"
  | "merged"
  | "conflicted"
  | "removed";

export interface WorktreeSandbox {
  id: string;
  branch: string;
  path: string;
  relativePath: string;
  /** Workspace-relative path prefixes this sub-agent may mutate. */
  ownedPaths: string[];
  baseCommit: string;
  createdAt: string;
  status: WorktreeSandboxStatus;
  mergedAt?: string;
  removedAt?: string;
  conflictFiles?: string[];
}

export interface WorktreeManifest {
  version: "0.1.0";
  worktrees: WorktreeSandbox[];
}

export interface CreateWorktreeOptions {
  id?: string;
  /** Required ownership boundary (directory or file prefixes). */
  ownedPaths: string[];
  baseRef?: string;
}

export interface MergeWorktreeResult {
  sandbox: WorktreeSandbox;
  mergedFiles: string[];
  conflictFiles: string[];
  ok: boolean;
}

export class WorktreeManagerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WorktreeManagerError";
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
    throw new WorktreeManagerError("git_failed", result.error.message);
  }
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || "git command failed").trim();
    throw new WorktreeManagerError("git_failed", message);
  }
  return (result.stdout ?? "").trim();
}

function gitOk(cwd: string, args: string[]): boolean {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return result.status === 0;
}

function ensureGitRepo(workspaceRoot: string): string {
  const root = resolve(workspaceRoot);
  if (!gitOk(root, ["rev-parse", "--is-inside-work-tree"])) {
    throw new WorktreeManagerError(
      "not_a_git_repo",
      `Workspace is not a git repository: ${root}`,
    );
  }
  return root;
}

function manifestPath(root: string): string {
  return join(root, MANIFEST_FILE);
}

function worktreeRoot(root: string): string {
  return join(root, WORKTREE_DIR);
}

export function loadWorktreeManifest(workspaceRoot: string): WorktreeManifest {
  const root = resolve(workspaceRoot);
  const absolute = manifestPath(root);
  if (!existsSync(absolute)) {
    return { version: "0.1.0", worktrees: [] };
  }
  try {
    const raw = JSON.parse(readFileSync(absolute, "utf8")) as WorktreeManifest;
    if (raw?.version !== "0.1.0" || !Array.isArray(raw.worktrees)) {
      return { version: "0.1.0", worktrees: [] };
    }
    return raw;
  } catch {
    return { version: "0.1.0", worktrees: [] };
  }
}

function saveManifest(root: string, manifest: WorktreeManifest): void {
  mkdirSync(join(root, ".projectos", "agent-tool-loop"), { recursive: true });
  writeFileSync(
    manifestPath(root),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

function newWorktreeId(): string {
  return `swt_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

function normalizeOwnedPaths(paths: readonly string[]): string[] {
  if (!paths.length) {
    throw new WorktreeManagerError(
      "owned_paths_required",
      "ownedPaths must declare at least one ownership boundary",
    );
  }
  const normalized = paths.map((path) => {
    const value = normalizeWorkspaceRelative(path);
    if (
      !value ||
      value.includes("\0") ||
      value.split("/").includes("..") ||
      value.startsWith("/")
    ) {
      throw new WorktreeManagerError(
        "invalid_owned_path",
        `ownedPaths entry must be workspace-relative: '${path}'`,
      );
    }
    return value;
  });
  return [...new Set(normalized)].sort();
}

function ownershipOverlaps(
  a: readonly string[],
  b: readonly string[],
): boolean {
  for (const left of a) {
    for (const right of b) {
      if (
        left === right ||
        left.startsWith(`${right}/`) ||
        right.startsWith(`${left}/`)
      ) {
        return true;
      }
    }
  }
  return false;
}

/** True when `relativePath` falls inside the sandbox ownership boundary. */
export function pathOwnedBySandbox(
  sandbox: Pick<WorktreeSandbox, "ownedPaths">,
  relativePath: string,
): boolean {
  return pathWithinAllowed(relativePath, sandbox.ownedPaths);
}

export function assertPathOwned(
  sandbox: Pick<WorktreeSandbox, "ownedPaths" | "id">,
  relativePath: string,
): string {
  const normalized = normalizeWorkspaceRelative(relativePath);
  if (!pathOwnedBySandbox(sandbox, normalized)) {
    throw new WorktreeManagerError(
      "ownership_violation",
      `Path '${normalized}' is outside ownership boundary of worktree '${sandbox.id}' ` +
        `(owned: ${sandbox.ownedPaths.join(", ")})`,
    );
  }
  return normalized;
}

/**
 * Create an isolated git worktree sandbox with an exclusive file-ownership
 * boundary relative to other *active* sandboxes.
 */
export function createIsolatedWorktree(
  workspaceRoot: string,
  options: CreateWorktreeOptions,
): WorktreeSandbox {
  const root = ensureGitRepo(workspaceRoot);
  const ownedPaths = normalizeOwnedPaths(options.ownedPaths);
  const id = options.id ?? newWorktreeId();
  if (!/^[a-zA-Z0-9._-]+$/u.test(id)) {
    throw new WorktreeManagerError("invalid_id", `Invalid worktree id: ${id}`);
  }

  const manifest = loadWorktreeManifest(root);
  if (manifest.worktrees.some((item) => item.id === id && item.status === "active")) {
    throw new WorktreeManagerError(
      "worktree_exists",
      `Active worktree '${id}' already exists`,
    );
  }

  for (const other of manifest.worktrees) {
    if (other.status !== "active") continue;
    if (ownershipOverlaps(ownedPaths, other.ownedPaths)) {
      throw new WorktreeManagerError(
        "ownership_conflict",
        `ownedPaths overlap active worktree '${other.id}' ` +
          `(${other.ownedPaths.join(", ")})`,
      );
    }
  }

  mkdirSync(worktreeRoot(root), { recursive: true });
  const checkoutPath = join(worktreeRoot(root), id);
  if (existsSync(checkoutPath)) {
    throw new WorktreeManagerError(
      "worktree_path_exists",
      `Worktree path already exists: ${checkoutPath}`,
    );
  }

  const baseRef = options.baseRef ?? "HEAD";
  const baseCommit = runGit(root, ["rev-parse", baseRef]);
  const branch = `projectos/atl/${id}`;

  runGit(root, ["worktree", "add", "-b", branch, checkoutPath, baseRef]);

  const record: WorktreeSandbox = {
    id,
    branch,
    path: checkoutPath,
    relativePath: relative(root, checkoutPath).replace(/\\/gu, "/"),
    ownedPaths,
    baseCommit,
    createdAt: new Date().toISOString(),
    status: "active",
  };

  saveManifest(root, {
    version: "0.1.0",
    worktrees: [
      ...manifest.worktrees.filter((item) => item.id !== id),
      record,
    ],
  });
  return record;
}

export function listIsolatedWorktrees(
  workspaceRoot: string,
): WorktreeSandbox[] {
  return loadWorktreeManifest(workspaceRoot).worktrees;
}

export function getIsolatedWorktree(
  workspaceRoot: string,
  worktreeId: string,
): WorktreeSandbox | undefined {
  return listIsolatedWorktrees(workspaceRoot).find((item) => item.id === worktreeId);
}

function requireActive(
  root: string,
  worktreeId: string,
): { manifest: WorktreeManifest; record: WorktreeSandbox } {
  const manifest = loadWorktreeManifest(root);
  const record = manifest.worktrees.find((item) => item.id === worktreeId);
  if (!record || record.status !== "active") {
    throw new WorktreeManagerError(
      "worktree_not_found",
      `Active worktree '${worktreeId}' not found`,
    );
  }
  return { manifest, record };
}

/** Commit dirty owned-path changes inside the sandbox (no-op when clean). */
export function commitOwnedChanges(
  workspaceRoot: string,
  worktreeId: string,
  message = "sub-agent owned changes",
): string | null {
  const root = ensureGitRepo(workspaceRoot);
  const { record } = requireActive(root, worktreeId);

  // Stage only owned paths.
  for (const owned of record.ownedPaths) {
    const abs = join(record.path, owned);
    if (!existsSync(abs) && !existsSync(join(record.path, owned))) {
      // Still allow git to stage deletions under the pathspec.
    }
    spawnSync("git", ["add", "-A", "--", owned], {
      cwd: record.path,
      encoding: "utf8",
    });
  }

  // Guard: reject staged files outside ownership; skip commit when nothing staged.
  const staged = runGit(record.path, ["diff", "--cached", "--name-only"])
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (staged.length === 0) {
    return null;
  }
  for (const file of staged) {
    assertPathOwned(record, file);
  }

  runGit(record.path, ["commit", "-m", message]);
  return runGit(record.path, ["rev-parse", "HEAD"]);
}

function listChangedOwnedFiles(
  root: string,
  baseCommit: string,
  tip: string,
  ownedPaths: readonly string[],
): string[] {
  const args = ["diff", "--name-only", baseCommit, tip, "--", ...ownedPaths];
  const out = runGit(root, args);
  return out
    ? out
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .sort()
    : [];
}

/**
 * Detect merge conflicts for owned paths: files modified on both the main
 * workspace tip and the sandbox branch since the sandbox base.
 */
export function detectWorktreeConflicts(
  workspaceRoot: string,
  worktreeId: string,
): string[] {
  const root = ensureGitRepo(workspaceRoot);
  const { record } = requireActive(root, worktreeId);

  // Ensure sandbox tip includes working-tree edits for detection accuracy.
  commitOwnedChanges(root, worktreeId, "pre-merge owned snapshot");

  const mainTip = runGit(root, ["rev-parse", "HEAD"]);
  const sandboxTip = runGit(root, ["rev-parse", record.branch]);

  const mainChanged = new Set(
    listChangedOwnedFiles(root, record.baseCommit, mainTip, record.ownedPaths),
  );
  const sandboxChanged = new Set(
    listChangedOwnedFiles(
      root,
      record.baseCommit,
      sandboxTip,
      record.ownedPaths,
    ),
  );

  const conflicts: string[] = [];
  for (const file of sandboxChanged) {
    if (mainChanged.has(file)) {
      // Both sides touched the same owned file — content conflict risk.
      // Confirm content actually diverges.
      const mainBlob = gitOk(root, ["cat-file", "-e", `${mainTip}:${file}`])
        ? runGit(root, ["show", `${mainTip}:${file}`])
        : null;
      const sandboxBlob = gitOk(root, [
        "cat-file",
        "-e",
        `${sandboxTip}:${file}`,
      ])
        ? runGit(root, ["show", `${sandboxTip}:${file}`])
        : null;
      const baseBlob = gitOk(root, [
        "cat-file",
        "-e",
        `${record.baseCommit}:${file}`,
      ])
        ? runGit(root, ["show", `${record.baseCommit}:${file}`])
        : null;

      const mainDiverged = mainBlob !== baseBlob;
      const sandboxDiverged = sandboxBlob !== baseBlob;
      if (mainDiverged && sandboxDiverged && mainBlob !== sandboxBlob) {
        conflicts.push(file);
      }
    }
  }
  return conflicts.sort();
}

/**
 * Ownership-scoped merge-back into the main workspace.
 * On conflict: marks sandbox conflicted and leaves the main worktree untouched.
 * On success: checks out owned paths from the sandbox branch into main.
 */
export function mergeWorktreeBack(
  workspaceRoot: string,
  worktreeId: string,
  options: { commitMessage?: string } = {},
): MergeWorktreeResult {
  const root = ensureGitRepo(workspaceRoot);
  const { manifest, record } = requireActive(root, worktreeId);

  commitOwnedChanges(
    root,
    worktreeId,
    options.commitMessage ?? "sub-agent merge commit",
  );

  const conflictFiles = detectWorktreeConflicts(root, worktreeId);
  if (conflictFiles.length > 0) {
    const conflicted: WorktreeSandbox = {
      ...record,
      status: "conflicted",
      conflictFiles,
    };
    saveManifest(root, {
      version: "0.1.0",
      worktrees: manifest.worktrees.map((item) =>
        item.id === record.id ? conflicted : item,
      ),
    });
    return {
      sandbox: conflicted,
      mergedFiles: [],
      conflictFiles,
      ok: false,
    };
  }

  const sandboxTip = runGit(root, ["rev-parse", record.branch]);
  const mergedFiles = listChangedOwnedFiles(
    root,
    record.baseCommit,
    sandboxTip,
    record.ownedPaths,
  );

  if (mergedFiles.length > 0) {
    // Bring owned paths from the sandbox branch into the main worktree + index.
    runGit(root, ["checkout", sandboxTip, "--", ...mergedFiles]);
  }

  const merged: WorktreeSandbox = {
    id: record.id,
    branch: record.branch,
    path: record.path,
    relativePath: record.relativePath,
    ownedPaths: record.ownedPaths,
    baseCommit: record.baseCommit,
    createdAt: record.createdAt,
    status: "merged",
    mergedAt: new Date().toISOString(),
    ...(record.removedAt ? { removedAt: record.removedAt } : {}),
  };
  saveManifest(root, {
    version: "0.1.0",
    worktrees: manifest.worktrees.map((item) =>
      item.id === record.id ? merged : item,
    ),
  });

  return {
    sandbox: merged,
    mergedFiles,
    conflictFiles: [],
    ok: true,
  };
}

/**
 * Remove a worktree checkout and prune stale worktree metadata. Optionally
 * deletes the sandbox branch.
 */
export function cleanupWorktree(
  workspaceRoot: string,
  worktreeId: string,
  options: { deleteBranch?: boolean } = {},
): WorktreeSandbox {
  const root = ensureGitRepo(workspaceRoot);
  const manifest = loadWorktreeManifest(root);
  const record = manifest.worktrees.find((item) => item.id === worktreeId);
  if (!record) {
    throw new WorktreeManagerError(
      "worktree_not_found",
      `Worktree '${worktreeId}' not found`,
    );
  }

  if (existsSync(record.path)) {
    try {
      runGit(root, ["worktree", "remove", "--force", record.path]);
    } catch {
      rmSync(record.path, { recursive: true, force: true });
      try {
        runGit(root, ["worktree", "prune"]);
      } catch {
        /* best-effort */
      }
    }
  } else {
    try {
      runGit(root, ["worktree", "prune"]);
    } catch {
      /* best-effort */
    }
  }

  if (options.deleteBranch !== false) {
    spawnSync("git", ["branch", "-D", record.branch], {
      cwd: root,
      encoding: "utf8",
    });
  }

  const updated: WorktreeSandbox = {
    ...record,
    status: "removed",
    removedAt: new Date().toISOString(),
  };
  saveManifest(root, {
    version: "0.1.0",
    worktrees: manifest.worktrees.map((item) =>
      item.id === record.id ? updated : item,
    ),
  });
  return updated;
}

/** Prune git worktrees and mark missing checkouts as removed. */
export function pruneWorktrees(workspaceRoot: string): WorktreeSandbox[] {
  const root = ensureGitRepo(workspaceRoot);
  try {
    runGit(root, ["worktree", "prune"]);
  } catch {
    /* best-effort */
  }

  const manifest = loadWorktreeManifest(root);
  const next: WorktreeSandbox[] = manifest.worktrees.map((item) => {
    if (item.status !== "active" && item.status !== "conflicted") return item;
    if (existsSync(item.path)) return item;
    return {
      ...item,
      status: "removed",
      removedAt: new Date().toISOString(),
    };
  });
  saveManifest(root, { version: "0.1.0", worktrees: next });
  return next;
}
