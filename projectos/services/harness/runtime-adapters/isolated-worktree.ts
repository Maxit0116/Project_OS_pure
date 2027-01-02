/**
 * Milestone X4-D — Opt-in isolated git worktree execution for external CLI
 * adapters (Claude Code / Codex / ACP).
 *
 * Parallel native-engine tasks never collide on the user's main working tree:
 * each run gets a disposable worktree, guaranteed cleanup, and an optional
 * unified-diff patch export of whatever the adapter mutated.
 *
 * Self-contained inside `runtime-adapters/` (does not import Path A
 * agent-tool-loop worktree managers). Uses `spawnSync("git", …)` with an
 * argv array — never a shell string. Injectable `git` for offline tests.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

import type { WorktreeBinding } from "./types.js";

const DEFAULT_WORKTREE_DIR = ".projectos/runtime-adapters/worktrees";

export type GitRunner = (
  cwd: string,
  args: readonly string[],
) => { status: number | null; stdout: string; stderr: string };

export interface IsolatedWorktreeOptions {
  /** Absolute path to the user's main workspace (must be a git repo). */
  workspaceRoot: string;
  /**
   * Optional stable id used in the branch / directory name. When omitted a
   * random suffix is generated.
   */
  id?: string;
  /** Base ref for the worktree (default `HEAD`). */
  baseRef?: string;
  /**
   * Directory that holds disposable worktrees, relative to workspaceRoot
   * (default `.projectos/runtime-adapters/worktrees`).
   */
  worktreeDir?: string;
  /**
   * When true (default), remove the worktree + branch in `finally` even if
   * the runner throws.
   */
  cleanup?: boolean;
  /**
   * When true (default), capture `git diff` against the base commit before
   * cleanup and return it as `patch`.
   */
  exportPatch?: boolean;
  /** Injectable git runner for offline / deterministic tests. */
  git?: GitRunner;
}

export interface IsolatedWorktreeHandle {
  binding: WorktreeBinding;
  id: string;
  branch: string;
  path: string;
  baseCommit: string;
  /** Remove the worktree + branch. Safe to call more than once. */
  dispose: () => void;
  /** Unified diff of worktree changes vs baseCommit (empty string if clean). */
  exportPatch: () => string;
}

export interface IsolatedWorktreeRunResult<T> {
  result: T;
  binding: WorktreeBinding;
  id: string;
  branch: string;
  path: string;
  baseCommit: string;
  /** Present when `exportPatch` was enabled (may be empty string). */
  patch?: string;
  cleanedUp: boolean;
}

export class IsolatedWorktreeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "IsolatedWorktreeError";
    this.code = code;
  }
}

function defaultGit(cwd: string, args: readonly string[]): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function runGit(
  git: GitRunner,
  cwd: string,
  args: readonly string[],
): string {
  const result = git(cwd, args);
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || "git command failed").trim();
    throw new IsolatedWorktreeError(
      "git_failed",
      message || `git ${args[0]} failed`,
    );
  }
  return result.stdout.trim();
}

function gitOk(git: GitRunner, cwd: string, args: readonly string[]): boolean {
  return git(cwd, args).status === 0;
}

function sanitizeId(raw: string | undefined): string {
  const trimmed = raw?.trim() || "";
  const base = trimmed
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (base) return base;
  return `rt-${randomBytes(4).toString("hex")}`;
}

/**
 * Create an isolated git worktree under the workspace. Callers MUST invoke
 * `dispose()` (or use {@link withIsolatedWorktree}) to avoid leaking branches.
 */
export function createIsolatedAdapterWorktree(
  options: IsolatedWorktreeOptions,
): IsolatedWorktreeHandle {
  const git = options.git ?? defaultGit;
  const workspaceRoot = resolve(options.workspaceRoot);
  if (!gitOk(git, workspaceRoot, ["rev-parse", "--is-inside-work-tree"])) {
    throw new IsolatedWorktreeError(
      "not_a_git_repo",
      `Workspace is not a git repository: ${workspaceRoot}`,
    );
  }

  const id = sanitizeId(options.id);
  const baseRef = options.baseRef?.trim() || "HEAD";
  const baseCommit = runGit(git, workspaceRoot, ["rev-parse", baseRef]);
  const relativeDir = options.worktreeDir?.trim() || DEFAULT_WORKTREE_DIR;
  const worktreeRoot = join(workspaceRoot, relativeDir);
  mkdirSync(worktreeRoot, { recursive: true });
  const path = join(worktreeRoot, id);
  const branch = `projectos/runtime-adapter/${id}`;

  // Remove a leftover worktree/branch from a prior crashed run with the same id.
  if (
    gitOk(git, workspaceRoot, ["show-ref", "--verify", `refs/heads/${branch}`])
  ) {
    git(workspaceRoot, ["worktree", "remove", "--force", path]);
    git(workspaceRoot, ["branch", "-D", branch]);
  }

  runGit(git, workspaceRoot, [
    "worktree",
    "add",
    "-b",
    branch,
    path,
    baseCommit,
  ]);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    git(workspaceRoot, ["worktree", "remove", "--force", path]);
    git(workspaceRoot, ["branch", "-D", branch]);
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {
      // Ignore.
    }
  };

  const exportPatchFn = (): string => {
    const unstaged = git(path, ["diff", "--binary", baseCommit]).stdout || "";
    const staged =
      git(path, ["diff", "--binary", "--cached", baseCommit]).stdout || "";
    const others =
      git(path, ["ls-files", "--others", "--exclude-standard"]).stdout || "";
    let untracked = "";
    for (const rel of others
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)) {
      const fileDiff = git(path, [
        "diff",
        "--no-index",
        "--binary",
        "/dev/null",
        rel,
      ]);
      // git diff --no-index returns 1 when files differ — that is expected.
      untracked += fileDiff.stdout || "";
    }
    return [staged, unstaged, untracked]
      .filter((part) => part.trim())
      .join("\n");
  };

  const binding: WorktreeBinding = {
    cwd: path,
    worktreePath: path,
    branch,
    baseRef: baseCommit,
    isolated: true,
  };

  return {
    binding,
    id,
    branch,
    path,
    baseCommit,
    dispose,
    exportPatch: exportPatchFn,
  };
}

/**
 * Run `fn` inside a freshly created isolated worktree and always tear it down.
 * Returns the function result plus an optional patch of worktree mutations.
 */
export async function withIsolatedWorktree<T>(
  options: IsolatedWorktreeOptions,
  fn: (
    binding: WorktreeBinding,
    handle: IsolatedWorktreeHandle,
  ) => Promise<T> | T,
): Promise<IsolatedWorktreeRunResult<T>> {
  const cleanup = options.cleanup !== false;
  const shouldExport = options.exportPatch !== false;
  const handle = createIsolatedAdapterWorktree(options);
  let patch: string | undefined;
  let result!: T;
  let threw: unknown;
  let ok = false;
  try {
    result = await fn(handle.binding, handle);
    if (shouldExport) {
      patch = handle.exportPatch();
    }
    ok = true;
  } catch (error) {
    threw = error;
  } finally {
    if (cleanup) {
      handle.dispose();
    }
  }
  if (!ok) {
    throw threw;
  }
  return {
    result,
    binding: handle.binding,
    id: handle.id,
    branch: handle.branch,
    path: handle.path,
    baseCommit: handle.baseCommit,
    ...(patch !== undefined ? { patch } : {}),
    cleanedUp: cleanup,
  };
}

/**
 * Create a throwaway temp git repo for offline isolated-worktree tests.
 */
export function createTempGitRepoForTests(git: GitRunner = defaultGit): {
  root: string;
  dispose: () => void;
} {
  const root = mkdtempSync(join(tmpdir(), "projectos-rt-wt-"));
  runGit(git, root, ["init"]);
  runGit(git, root, ["config", "user.email", "runtime-adapters@test.local"]);
  runGit(git, root, ["config", "user.name", "Runtime Adapters Test"]);
  writeFileSync(join(root, "README.md"), "# test\n", "utf8");
  runGit(git, root, ["add", "README.md"]);
  runGit(git, root, ["commit", "-m", "init"]);
  return {
    root,
    dispose: () => {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {
        // Ignore.
      }
    },
  };
}
