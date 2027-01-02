/**
 * Shared git / worktree helpers for the X2-C worktree orchestrator.
 * Self-contained — does not import harness or agent-tool-loop.
 */

import {
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
  cpSync,
  readdirSync,
  statSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

export class WorktreeOrchestratorError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WorktreeOrchestratorError";
    this.code = code;
  }
}

export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  status: number | null;
}

export function runGit(
  cwd: string,
  args: readonly string[],
): GitResult {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").replace(/\n$/u, ""),
    stderr: (result.stderr ?? "").trim(),
    status: result.status,
  };
}

export function runGitOrThrow(cwd: string, args: readonly string[]): string {
  const result = runGit(cwd, args);
  if (!result.ok) {
    throw new WorktreeOrchestratorError(
      "git_failed",
      result.stderr || result.stdout || `git ${args.join(" ")} failed`,
    );
  }
  return result.stdout;
}

export function isGitRepository(workspaceRoot: string): boolean {
  const root = resolve(workspaceRoot);
  if (!existsSync(root)) return false;
  return runGit(root, ["rev-parse", "--is-inside-work-tree"]).ok;
}

export function ensureGitRepo(workspaceRoot: string): string {
  const root = resolve(workspaceRoot);
  if (!isGitRepository(root)) {
    throw new WorktreeOrchestratorError(
      "not_a_git_repo",
      `Workspace is not a git repository: ${root}`,
    );
  }
  return root;
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

export function normalizeRelPath(path: string): string {
  return path.replace(/\\/gu, "/").replace(/^\.\/+/u, "").replace(/^\/+/u, "");
}

/** True when two ownership / path prefixes overlap (equal or nested). */
export function pathsOverlap(a: string, b: string): boolean {
  const left = normalizeRelPath(a);
  const right = normalizeRelPath(b);
  if (!left || !right) return false;
  return (
    left === right ||
    left.startsWith(`${right}/`) ||
    right.startsWith(`${left}/`)
  );
}

/** Return intersecting path prefixes between two ownership sets. */
export function predictConflicts(
  ownedA: readonly string[],
  ownedB: readonly string[],
): string[] {
  const hits: string[] = [];
  for (const a of ownedA) {
    for (const b of ownedB) {
      if (pathsOverlap(a, b)) {
        hits.push(`${normalizeRelPath(a)} ↔ ${normalizeRelPath(b)}`);
      }
    }
  }
  return [...new Set(hits)].sort();
}

export interface ManagedWorktree {
  id: string;
  path: string;
  branch: string;
  gitRoot: string;
  baseCommit: string;
}

export interface CreateManagedWorktreeOptions {
  id?: string;
  branchPrefix?: string;
  baseRef?: string;
  parentDir: string;
}

/** Create a real `git worktree add -b <branch>` sandbox under parentDir. */
export function createManagedWorktree(
  repoRoot: string,
  options: CreateManagedWorktreeOptions,
): ManagedWorktree {
  const root = ensureGitRepo(repoRoot);
  const id = options.id ?? newId("wt");
  if (!/^[a-zA-Z0-9._-]+$/u.test(id)) {
    throw new WorktreeOrchestratorError("invalid_id", `Invalid worktree id: ${id}`);
  }
  mkdirSync(options.parentDir, { recursive: true });
  const checkoutPath = join(options.parentDir, id);
  if (existsSync(checkoutPath)) {
    throw new WorktreeOrchestratorError(
      "worktree_path_exists",
      `Worktree path already exists: ${checkoutPath}`,
    );
  }
  const baseRef = options.baseRef ?? "HEAD";
  const baseCommit = runGitOrThrow(root, ["rev-parse", baseRef]);
  const prefix = options.branchPrefix ?? "projectos/wo";
  const branch = `${prefix}/${id}`;
  const add = runGit(root, [
    "worktree",
    "add",
    "-b",
    branch,
    checkoutPath,
    baseRef,
  ]);
  if (!add.ok) {
    throw new WorktreeOrchestratorError(
      "worktree_add_failed",
      add.stderr || add.stdout || "git worktree add failed",
    );
  }
  return {
    id,
    path: checkoutPath,
    branch,
    gitRoot: root,
    baseCommit,
  };
}

/** Force-remove a managed worktree and delete its branch when possible. */
export function removeManagedWorktree(worktree: ManagedWorktree): void {
  const remove = runGit(worktree.gitRoot, [
    "worktree",
    "remove",
    "--force",
    worktree.path,
  ]);
  if (!remove.ok && existsSync(worktree.path)) {
    rmSync(worktree.path, { recursive: true, force: true });
    runGit(worktree.gitRoot, ["worktree", "prune"]);
  }
  // Drop the temporary branch (ignore failure if already gone / checked out).
  runGit(worktree.gitRoot, ["branch", "-D", worktree.branch]);
}

export interface WorkspaceChangeSet {
  modified: string[];
  deleted: string[];
}

export function listGitChanges(workspacePath: string): WorkspaceChangeSet {
  const status = runGit(workspacePath, ["status", "--porcelain", "-uall"]);
  const modified: string[] = [];
  const deleted: string[] = [];
  if (!status.ok) return { modified, deleted };
  for (const raw of status.stdout.split("\n")) {
    const line = raw.replace(/\r$/u, "");
    if (!line || line.length < 4) continue;
    const code = line.slice(0, 2);
    let pathPart = line.slice(3);
    if (pathPart.includes(" -> ")) {
      pathPart = pathPart.split(" -> ").pop()!.trim();
    }
    if (
      (pathPart.startsWith('"') && pathPart.endsWith('"')) ||
      (pathPart.startsWith("'") && pathPart.endsWith("'"))
    ) {
      pathPart = pathPart.slice(1, -1);
    }
    const rel = normalizeRelPath(pathPart);
    if (!rel || rel === "." || rel === "..") continue;
    if (code[0] === "D" || code[1] === "D") {
      deleted.push(rel);
    } else {
      modified.push(rel);
    }
  }
  return {
    modified: [...new Set(modified)].sort(),
    deleted: [...new Set(deleted)].sort(),
  };
}

/** Export a unified diff of unstaged + untracked changes from a worktree. */
export function exportWorktreePatch(workspacePath: string): string {
  const tracked = runGit(workspacePath, ["diff", "HEAD"]);
  const untracked = runGit(workspacePath, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);
  const parts: string[] = [];
  if (tracked.ok && tracked.stdout.trim()) {
    parts.push(tracked.stdout);
  }
  if (untracked.ok && untracked.stdout.trim()) {
    for (const file of untracked.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) {
      const abs = join(workspacePath, file);
      if (!existsSync(abs) || !statSync(abs).isFile()) continue;
      const body = readFileSync(abs, "utf8");
      const lines = body.split("\n");
      const plus = lines.map((l) => `+${l}`).join("\n");
      parts.push(
        [
          `diff --git a/${file} b/${file}`,
          "new file mode 100644",
          `--- /dev/null`,
          `+++ b/${file}`,
          `@@ -0,0 +1,${Math.max(1, lines.length)} @@`,
          plus,
        ].join("\n"),
      );
    }
  }
  return parts.join("\n");
}

/** Count +/- hunk lines in a unified diff (excludes file headers). */
export function countDiffLinePenalty(unifiedDiff: string): number {
  let n = 0;
  for (const line of unifiedDiff.split("\n")) {
    if (!line) continue;
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+") || line.startsWith("-")) n += 1;
  }
  return n;
}

/**
 * Apply candidate edits into the target workspace by copying changed files
 * (and deleting removed ones). Returns true when anything was touched.
 */
export function applyWorktreeChangesToTarget(
  candidatePath: string,
  targetWorkspace: string,
  hintChangedFiles?: readonly string[],
): boolean {
  const target = resolve(targetWorkspace);
  let changes = listGitChanges(candidatePath);
  if (
    changes.modified.length === 0 &&
    changes.deleted.length === 0 &&
    hintChangedFiles &&
    hintChangedFiles.length > 0
  ) {
    changes = { modified: [...hintChangedFiles], deleted: [] };
  }
  if (changes.modified.length === 0 && changes.deleted.length === 0) {
    return false;
  }

  let touched = false;
  for (const rel of changes.deleted) {
    const dest = join(target, rel);
    if (existsSync(dest)) {
      rmSync(dest, { force: true });
      touched = true;
    }
  }
  for (const rel of changes.modified) {
    const src = join(candidatePath, rel);
    if (!existsSync(src)) continue;
    const dest = join(target, rel);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest);
    touched = true;
  }
  return touched;
}

const SKIP_WALK = new Set([".git", "node_modules", ".projectos", ".DS_Store"]);

export function walkRelativeFiles(root: string, base = root): string[] {
  const out: string[] = [];
  if (!existsSync(root)) return out;
  for (const entry of readdirSync(root)) {
    if (SKIP_WALK.has(entry)) continue;
    const abs = join(root, entry);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...walkRelativeFiles(abs, base));
    } else if (st.isFile()) {
      out.push(normalizeRelPath(relative(base, abs)));
    }
  }
  return out;
}

/** Write a tiny marker file used by tests to prove cleanup ran. */
export function writeCleanupSentinel(dir: string): void {
  try {
    if (existsSync(dir)) {
      writeFileSync(join(dir, ".cleaned"), "1\n", "utf8");
    }
  } catch {
    // ignore
  }
}
