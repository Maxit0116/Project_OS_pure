import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { CapabilityContext, ToolPermissionRule } from "../contracts/tool-policy.js";
import type { ToolResult, ToolResultDiffStats } from "../contracts/tool-result.js";
import { ProjectOSError } from "../errors.js";
import { loadToolPermissionDocument } from "./harness/permissions.js";
import { evaluateToolCall } from "./harness/tool-policy.js";
import { deniedToolResult, sealToolResult } from "./harness/tool-result.js";
import { pathHasCodeGraphComponent } from "./code-graph/ignore.js";

const DEFAULT_MAX_DIFF_CHARS = 32_000;
/** Keep Electron main responsive — hung `gh` must not beach-ball the UI. */
const GH_SPAWN_TIMEOUT_MS = 8_000;
const GH_SPAWN_MAX_BUFFER = 2 * 1024 * 1024;

type GhSpawnResult = {
  ok: boolean;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  message: string;
};

/**
 * Async `gh` — never use spawnSync for network-bound CLI on Electron main.
 * A hung sync spawn freezes window chrome and shows the system wait cursor.
 */
function runGhAsync(
  workspaceRoot: string,
  args: string[],
  timeoutMs: number = GH_SPAWN_TIMEOUT_MS,
): Promise<GhSpawnResult> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const finish = (result: GhSpawnResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn("gh", args, {
      cwd: workspaceRoot,
      env: process.env,
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length < GH_SPAWN_MAX_BUFFER) {
        stdout += chunk;
        if (stdout.length > GH_SPAWN_MAX_BUFFER) {
          stdout = stdout.slice(0, GH_SPAWN_MAX_BUFFER);
        }
      }
    });
    child.stderr?.on("data", (chunk: string) => {
      if (stderr.length < GH_SPAWN_MAX_BUFFER) {
        stderr += chunk;
        if (stderr.length > GH_SPAWN_MAX_BUFFER) {
          stderr = stderr.slice(0, GH_SPAWN_MAX_BUFFER);
        }
      }
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      finish({
        ok: false,
        timedOut: false,
        stdout,
        stderr,
        message: error.message || "gh unavailable",
      });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const failed = timedOut || signal === "SIGTERM" || code !== 0;
      finish({
        ok: !failed,
        timedOut,
        stdout,
        stderr,
        message: (
          timedOut
            ? "GitHub CLI timed out."
            : stderr || stdout || (signal ? `gh killed (${signal})` : "gh unavailable")
        ).trim(),
      });
    });
  });
}

export interface GitDiffResult {
  diff: string;
  disposition: "exact" | "truncated";
  byteLength: number;
  includedByteLength: number;
}

function runGit(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) {
    throw new ProjectOSError(
      "git_context_unavailable",
      result.error.message,
    );
  }
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || "git command failed").trim();
    throw new ProjectOSError("git_context_unavailable", message);
  }
  return result.stdout ?? "";
}

function ensureGitRepo(workspaceRoot: string): void {
  if (!existsSync(join(workspaceRoot, ".git"))) {
    throw new ProjectOSError(
      "git_context_unavailable",
      "Workspace is not a git repository",
    );
  }
}

function truncateDiff(diff: string, maxChars: number): GitDiffResult {
  const byteLength = Buffer.byteLength(diff, "utf8");
  if (diff.length <= maxChars) {
    return {
      diff,
      disposition: "exact",
      byteLength,
      includedByteLength: byteLength,
    };
  }
  const truncated = diff.slice(0, maxChars);
  return {
    diff: truncated,
    disposition: "truncated",
    byteLength,
    includedByteLength: Buffer.byteLength(truncated, "utf8"),
  };
}

export function getWorkingTreeDiff(
  workspaceRoot: string,
  maxChars = DEFAULT_MAX_DIFF_CHARS,
): GitDiffResult {
  ensureGitRepo(workspaceRoot);
  const diff = runGit(workspaceRoot, ["diff", "--no-color"]);
  const staged = runGit(workspaceRoot, ["diff", "--cached", "--no-color"]);
  const combined = [diff, staged].filter(Boolean).join("\n");
  return truncateDiff(combined || "(no changes)", maxChars);
}

export function getBranchDiff(
  workspaceRoot: string,
  base = "main",
  maxChars = DEFAULT_MAX_DIFF_CHARS,
): GitDiffResult {
  ensureGitRepo(workspaceRoot);
  const diff = runGit(workspaceRoot, [
    "diff",
    "--no-color",
    `${base}...HEAD`,
  ]);
  return truncateDiff(diff || "(no changes vs base)", maxChars);
}

export interface GitReadOnlyStatus {
  branch: string | null;
  dirty: boolean;
  ahead?: number;
  behind?: number;
  diffTruncated: boolean;
  diffStats?: ToolResultDiffStats;
  error?: string;
}

/**
 * Read-only repository status. Not a git repository is an error result,
 * not an exception. `ahead` / `behind` are omitted when no upstream exists.
 * A truncated diff must not be applied as a complete patch.
 */
export function readGitRepositoryStatus(
  workspaceRoot: string,
  maxChars = DEFAULT_MAX_DIFF_CHARS,
): GitReadOnlyStatus {
  const inside = tryGit(workspaceRoot, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.stdout.trim() !== "true") {
    return {
      branch: null,
      dirty: false,
      diffTruncated: false,
      error: "Workspace is not a git repository",
    };
  }

  const branchResult = tryGit(workspaceRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!branchResult.ok) {
    return {
      branch: null,
      dirty: false,
      diffTruncated: false,
      error: branchResult.message,
    };
  }

  const porcelain = tryGit(workspaceRoot, ["status", "--porcelain"]);
  if (!porcelain.ok) {
    return {
      branch: branchResult.stdout.trim() || null,
      dirty: false,
      diffTruncated: false,
      error: porcelain.message,
    };
  }

  const porcelainLines = porcelain.stdout
    .split(/\r?\n/u)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0 && !gitStatusLineIsCodeGraph(line));
  const status: GitReadOnlyStatus = {
    branch: branchResult.stdout.trim() || null,
    dirty: porcelainLines.length > 0,
    diffTruncated: false,
  };

  const upstream = tryGit(workspaceRoot, [
    "rev-parse",
    "--abbrev-ref",
    "--symbolic-full-name",
    "@{upstream}",
  ]);
  if (upstream.ok && upstream.stdout.trim()) {
    const counts = tryGit(workspaceRoot, [
      "rev-list",
      "--left-right",
      "--count",
      "HEAD...@{upstream}",
    ]);
    if (counts.ok) {
      const [ahead, behind] = counts.stdout.trim().split(/\s+/).map(Number);
      if (
        ahead !== undefined &&
        behind !== undefined &&
        Number.isInteger(ahead) &&
        Number.isInteger(behind)
      ) {
        status.ahead = ahead;
        status.behind = behind;
      }
    }
  }

  try {
    const diff = getWorkingTreeDiff(workspaceRoot, maxChars);
    status.diffTruncated = diff.disposition === "truncated";
  } catch (error) {
    status.error = error instanceof Error ? error.message : "git diff failed";
  }

  const stats = readDiffStats(workspaceRoot);
  if (stats) status.diffStats = stats;
  return status;
}

/**
 * Server query. Allowed at the same level as `list_files`: read-only, no write
 * capability. Deny and ask return a ToolResult and do not run git.
 */
export function queryGitReadOnlyStatus(
  workspaceRoot: string,
  policy: CapabilityContext,
  options: { rules?: readonly ToolPermissionRule[]; maxChars?: number } = {},
): ToolResult {
  const decision = evaluateToolCall(
    { tool: "git_status" },
    policy,
    { rules: options.rules ?? loadToolPermissionDocument(workspaceRoot).rules },
  );
  if (decision.decision !== "allow") {
    return deniedToolResult("git_status", decision.reason);
  }
  return gitStatusToToolResult(readGitRepositoryStatus(workspaceRoot, options.maxChars));
}

export function gitStatusToToolResult(status: GitReadOnlyStatus): ToolResult {
  if (status.error) {
    return sealToolResult({
      tool: "git_status",
      ok: false,
      exitCode: null,
      summary: status.error,
      output: status.error,
      truncated: false,
    });
  }

  const parts = [
    status.branch ? `On branch ${status.branch}.` : "Detached HEAD.",
    status.dirty ? "Dirty." : "Clean.",
  ];
  if (status.ahead !== undefined && status.behind !== undefined) {
    parts.push(`Ahead ${status.ahead}, behind ${status.behind}.`);
  }
  if (status.diffTruncated) {
    parts.push("Working tree diff is truncated and is not a complete patch.");
  }
  const summary = parts.join(" ");
  return sealToolResult({
    tool: "git_status",
    ok: true,
    exitCode: 0,
    summary,
    output: summary,
    truncated: status.diffTruncated,
    ...(status.diffStats ? { artifacts: { diffStats: status.diffStats } } : {}),
  });
}

function readDiffStats(workspaceRoot: string): ToolResultDiffStats | undefined {
  const unstaged = tryGit(workspaceRoot, ["diff", "--numstat"]);
  const staged = tryGit(workspaceRoot, ["diff", "--cached", "--numstat"]);
  if (!unstaged.ok && !staged.ok) return undefined;
  let files = 0;
  let additions = 0;
  let deletions = 0;
  for (const line of `${unstaged.ok ? unstaged.stdout : ""}\n${staged.ok ? staged.stdout : ""}`.split("\n")) {
    const match = line.match(/^(\d+)\t(\d+)\t(.+)$/);
    if (!match) continue;
    files += 1;
    additions += Number(match[1]);
    deletions += Number(match[2]);
  }
  return { files, additions, deletions };
}

type TryGitOptions = {
  /** When set, injects a one-shot GitHub HTTPS Authorization header (never written to git config). */
  accessToken?: string | undefined;
};

function gitStatusLineIsCodeGraph(line: string): boolean {
  const path = line.slice(3).trim().replace(/^"+|"+$/g, "");
  const renamed = path.includes(" -> ") ? path.split(" -> ").pop() ?? path : path;
  return pathHasCodeGraphComponent(renamed);
}

function tryGit(
  cwd: string,
  args: string[],
  options: TryGitOptions = {},
): { ok: true; stdout: string } | { ok: false; message: string } {
  if (!existsSync(cwd)) {
    return { ok: false, message: "Workspace is not a git repository" };
  }
  const gitArgs =
    options.accessToken && options.accessToken.trim()
      ? [
          "-c",
          `http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from(
            `x-access-token:${options.accessToken.trim()}`,
            "utf8",
          ).toString("base64")}`,
          ...args,
        ]
      : args;
  const result = spawnSync("git", gitArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) return { ok: false, message: result.error.message };
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || "git command failed").trim();
    return { ok: false, message };
  }
  return { ok: true, stdout: result.stdout ?? "" };
}

export function readGitRemoteUrl(workspaceRoot: string): string | undefined {
  const result = tryGit(workspaceRoot, ["remote", "get-url", "origin"]);
  if (!result.ok) return undefined;
  const url = result.stdout.trim();
  return url || undefined;
}

export function readGitDefaultBranch(workspaceRoot: string): string | null {
  const symbolic = tryGit(workspaceRoot, [
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
  ]);
  if (symbolic.ok) {
    const match = symbolic.stdout.trim().match(/refs\/remotes\/origin\/(.+)$/);
    if (match?.[1]) return match[1];
  }
  for (const candidate of ["main", "master"]) {
    const local = tryGit(workspaceRoot, [
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${candidate}`,
    ]);
    if (local.ok) return candidate;
  }
  return null;
}

export interface ListedGitBranch {
  name: string;
  id: string;
  current: boolean;
  remote: boolean;
  upstream?: string;
  ahead?: number;
  behind?: number;
}

export interface ListedGitBranchSet {
  defaultBranch: string | null;
  currentBranch: string | null;
  branches: ListedGitBranch[];
}

/** Local heads + remote-tracking branches (origin/*), de-duplicated by short name preference for locals. */
export function listGitBranches(workspaceRoot: string): ListedGitBranchSet {
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return {
      defaultBranch: null,
      currentBranch: null,
      branches: [],
    };
  }

  const defaultBranch = readGitDefaultBranch(workspaceRoot);
  const currentBranch = status.branch;
  const byName = new Map<string, ListedGitBranch>();

  const local = tryGit(workspaceRoot, [
    "for-each-ref",
    "--format=%(refname:short)%09%(upstream:short)%09%(HEAD)",
    "refs/heads",
  ]);
  if (local.ok) {
    for (const line of local.stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [name, upstream, headFlag] = trimmed.split("\t");
      if (!name) continue;
      const entry: ListedGitBranch = {
        name,
        id: `branch:${name}`,
        current: headFlag === "*",
        remote: false,
        ...(upstream ? { upstream } : {}),
      };
      if (entry.current && status.ahead !== undefined) entry.ahead = status.ahead;
      if (entry.current && status.behind !== undefined) entry.behind = status.behind;
      byName.set(name, entry);
    }
  }

  const remotes = tryGit(workspaceRoot, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/remotes/origin",
  ]);
  if (remotes.ok) {
    for (const line of remotes.stdout.split("\n")) {
      const full = line.trim();
      if (!full || full === "origin/HEAD") continue;
      const short = full.replace(/^origin\//, "");
      if (!short || byName.has(short)) continue;
      byName.set(short, {
        name: short,
        id: `branch:${short}`,
        current: false,
        remote: true,
        upstream: full,
      });
    }
  }

  const branches = [...byName.values()].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    if (a.name === defaultBranch) return -1;
    if (b.name === defaultBranch) return 1;
    return a.name.localeCompare(b.name);
  });

  return { defaultBranch, currentBranch, branches };
}

/** Merge GitHub API branch names into a local listing (remote-only names marked remote). */
export function mergeRemoteApiBranches(
  listed: ListedGitBranchSet,
  apiBranchNames: string[],
): ListedGitBranchSet {
  if (apiBranchNames.length === 0) return listed;
  const byName = new Map(listed.branches.map((branch) => [branch.name, branch]));
  for (const name of apiBranchNames) {
    const trimmed = name.trim();
    if (!trimmed || byName.has(trimmed)) continue;
    byName.set(trimmed, {
      name: trimmed,
      id: `branch:${trimmed}`,
      current: false,
      remote: true,
      upstream: `origin/${trimmed}`,
    });
  }
  const defaultBranch = listed.defaultBranch;
  const branches = [...byName.values()].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    if (a.name === defaultBranch) return -1;
    if (b.name === defaultBranch) return 1;
    return a.name.localeCompare(b.name);
  });
  return {
    defaultBranch: listed.defaultBranch,
    currentBranch: listed.currentBranch,
    branches,
  };
}

function resolveBranchStartPoint(
  workspaceRoot: string,
  from: string | undefined,
): string {
  const requested = from?.trim();
  if (!requested) {
    const status = readGitRepositoryStatus(workspaceRoot);
    return status.branch || "HEAD";
  }
  const local = tryGit(workspaceRoot, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${requested}`,
  ]);
  if (local.ok) return requested;
  const remote = tryGit(workspaceRoot, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/remotes/origin/${requested}`,
  ]);
  if (remote.ok) return `origin/${requested}`;
  if (requested.startsWith("origin/")) return requested;
  return requested;
}

export type GitMutationCode = "WORKING_TREE_DIRTY" | "MERGE_CONFLICT";

export interface GitMutationResult {
  ok: boolean;
  branch?: string | null;
  message: string;
  /** Stable code for UI recovery — prefer over parsing `message`. */
  code?: GitMutationCode;
}

export type GitAuthOptions = {
  accessToken?: string | undefined;
};

/** Ensure a single remote-tracking ref exists (used before checkout / branch-from). */
function ensureRemoteTrackingBranch(
  workspaceRoot: string,
  branch: string,
  options: GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  const existing = tryGit(workspaceRoot, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/remotes/origin/${name}`,
  ]);
  if (existing.ok) return { ok: true, branch: name, message: `origin/${name} present.` };
  const fetched = tryGit(
    workspaceRoot,
    [
      "fetch",
      "--prune",
      "origin",
      `+refs/heads/${name}:refs/remotes/origin/${name}`,
    ],
    { accessToken: options.accessToken },
  );
  if (!fetched.ok) {
    return {
      ok: false,
      message: `Could not fetch origin/${name}: ${fetched.message}`,
    };
  }
  return { ok: true, branch: name, message: `Fetched origin/${name}.` };
}

/**
 * Stash tracked + untracked dirty files (recoverable). Does not switch branches.
 * Used by GitHub Graph dirty-tree repair after explicit user confirmation.
 */
export function stashGitWorkingTree(
  workspaceRoot: string,
  message?: string,
): GitMutationResult {
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  if (!status.dirty) {
    return {
      ok: true,
      branch: status.branch,
      message: "Working tree is already clean.",
    };
  }
  const label = (message ?? "Project OS: stash before branch switch").trim();
  const args = ["stash", "push", "-u", "-m", label];
  const stashed = tryGit(workspaceRoot, args);
  if (!stashed.ok) {
    return {
      ok: false,
      branch: status.branch,
      message: `Stash failed: ${stashed.message}`,
    };
  }
  const after = readGitRepositoryStatus(workspaceRoot);
  if (after.dirty) {
    return {
      ok: false,
      branch: after.branch ?? status.branch,
      message:
        "Stash completed but the working tree is still dirty — changes remain recoverable in the worktree/stash.",
    };
  }
  return {
    ok: true,
    branch: after.branch ?? status.branch,
    message: `Stashed uncommitted changes (${label}).`,
  };
}

/**
 * Stage all changes and create a local WIP commit. Does not push.
 * Used by GitHub Graph dirty-tree repair after explicit user confirmation.
 */
export function commitGitWorkingTree(
  workspaceRoot: string,
  message: string,
): GitMutationResult {
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  if (!status.branch) {
    return { ok: false, message: "Detached HEAD — checkout a branch first." };
  }
  if (!status.dirty) {
    return {
      ok: true,
      branch: status.branch,
      message: "Working tree is already clean.",
    };
  }
  const commitMessage = message.trim();
  if (!commitMessage) {
    return { ok: false, message: "Commit message is required." };
  }
  const staged = tryGit(workspaceRoot, ["add", "-A"]);
  if (!staged.ok) {
    return {
      ok: false,
      branch: status.branch,
      message: `Could not stage changes: ${staged.message}`,
    };
  }
  const committed = tryGit(workspaceRoot, ["commit", "-m", commitMessage]);
  if (!committed.ok) {
    return {
      ok: false,
      branch: status.branch,
      message: `Commit failed: ${committed.message}`,
    };
  }
  const after = readGitRepositoryStatus(workspaceRoot);
  if (after.dirty) {
    return {
      ok: false,
      branch: after.branch ?? status.branch,
      message:
        "Commit finished but the working tree is still dirty — inspect remaining paths; prior changes should still be recoverable.",
    };
  }
  return {
    ok: true,
    branch: after.branch ?? status.branch,
    message: `Committed WIP on ${status.branch}.`,
  };
}

/** Refuse when the working tree is dirty — no auto-stash in v1. */
export function checkoutGitBranch(
  workspaceRoot: string,
  branch: string,
  options: GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  if (!name) return { ok: false, message: "Branch name is required." };
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  if (status.dirty) {
    return {
      ok: false,
      code: "WORKING_TREE_DIRTY",
      message:
        "Working tree is dirty. Commit or stash changes before switching branches.",
    };
  }
  const result = tryGit(workspaceRoot, ["checkout", name]);
  if (result.ok) {
    return { ok: true, branch: name, message: `Checked out ${name}.` };
  }
  const ensured = ensureRemoteTrackingBranch(workspaceRoot, name, options);
  if (!ensured.ok) {
    return { ok: false, message: result.message };
  }
  const createTrack = tryGit(workspaceRoot, [
    "checkout",
    "-b",
    name,
    "--track",
    `origin/${name}`,
  ]);
  if (!createTrack.ok) {
    return { ok: false, message: createTrack.message || result.message };
  }
  return { ok: true, branch: name, message: `Checked out ${name} (tracking origin/${name}).` };
}

export function createGitBranch(
  workspaceRoot: string,
  branch: string,
  options: {
    from?: string | undefined;
    checkout?: boolean | undefined;
    /** Push the new branch to origin after local create (GitHub Graph default). */
    push?: boolean | undefined;
  } & GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  if (!name) return { ok: false, message: "Branch name is required." };
  if (!/^[A-Za-z0-9._/\-]+$/.test(name)) {
    return { ok: false, message: "Branch name contains invalid characters." };
  }
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  const from = options.from?.trim();
  if (from) {
    const local = tryGit(workspaceRoot, [
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${from}`,
    ]);
    const remote = tryGit(workspaceRoot, [
      "show-ref",
      "--verify",
      "--quiet",
      `refs/remotes/origin/${from}`,
    ]);
    if (!local.ok && !remote.ok) {
      const ensured = ensureRemoteTrackingBranch(workspaceRoot, from, options);
      if (!ensured.ok) return ensured;
    }
  }
  const base = resolveBranchStartPoint(workspaceRoot, options.from);
  let created: GitMutationResult;
  if (options.checkout !== false) {
    if (status.dirty) {
      return {
        ok: false,
        code: "WORKING_TREE_DIRTY",
        message:
          "Working tree is dirty. Commit or stash changes before creating and switching to a branch.",
      };
    }
    const result = tryGit(workspaceRoot, ["checkout", "-b", name, base]);
    if (!result.ok) return { ok: false, message: result.message };
    created = {
      ok: true,
      branch: name,
      message: `Created and checked out ${name} from ${base}.`,
    };
  } else {
    const result = tryGit(workspaceRoot, ["branch", name, base]);
    if (!result.ok) return { ok: false, message: result.message };
    created = {
      ok: true,
      branch: name,
      message: `Created ${name} from ${base}.`,
    };
  }

  if (!options.push) return created;

  const pushed = pushGitBranch(workspaceRoot, name, {
    accessToken: options.accessToken,
  });
  if (!pushed.ok) {
    return {
      ok: false,
      branch: name,
      message: `Created local branch '${name}', but push to origin failed: ${pushed.message}`,
    };
  }
  return {
    ok: true,
    branch: name,
    message: `${created.message} Pushed to origin.`,
  };
}

/**
 * Fetch all origin heads into remote-tracking refs.
 * Uses an explicit refspec so single-branch clones still learn other remotes.
 * Optional accessToken authenticates HTTPS GitHub remotes without rewriting git config.
 */
export function fetchGitRemote(
  workspaceRoot: string,
  options: GitAuthOptions = {},
): GitMutationResult {
  const auth = { accessToken: options.accessToken };
  const result = tryGit(
    workspaceRoot,
    [
      "fetch",
      "--prune",
      "origin",
      "+refs/heads/*:refs/remotes/origin/*",
    ],
    auth,
  );
  if (!result.ok) {
    const fallback = tryGit(workspaceRoot, ["fetch", "--prune", "origin"], auth);
    if (!fallback.ok) return { ok: false, message: fallback.message };
    return {
      ok: true,
      message:
        "Fetched origin (narrow refspec). Some remote branches may still be missing.",
    };
  }
  return { ok: true, message: "Fetched all origin branches." };
}

/** Push a local branch to origin (sets upstream). Used before Create PR. */
export function pushGitBranch(
  workspaceRoot: string,
  branch: string,
  options: GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  if (!name) return { ok: false, message: "Branch name is required." };
  const local = tryGit(workspaceRoot, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${name}`,
  ]);
  if (!local.ok) {
    return {
      ok: false,
      message: `Local branch '${name}' does not exist. Checkout or create it before pushing.`,
    };
  }
  const result = tryGit(
    workspaceRoot,
    ["push", "-u", "origin", name],
    { accessToken: options.accessToken },
  );
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, branch: name, message: `Pushed ${name} to origin.` };
}

const BRANCH_NAME_RE = /^[A-Za-z0-9._/\-]+$/;

function ensureLocalBranch(
  workspaceRoot: string,
  branch: string,
  options: GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  const local = tryGit(workspaceRoot, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${name}`,
  ]);
  if (local.ok) return { ok: true, branch: name, message: `Local branch ${name} ready.` };
  const ensured = ensureRemoteTrackingBranch(workspaceRoot, name, options);
  if (!ensured.ok) {
    return {
      ok: false,
      message: `Branch '${name}' does not exist locally or on origin.`,
    };
  }
  const created = tryGit(workspaceRoot, [
    "branch",
    "--track",
    name,
    `origin/${name}`,
  ]);
  if (!created.ok) {
    return { ok: false, message: created.message };
  }
  return { ok: true, branch: name, message: `Created local tracking branch ${name}.` };
}

/** Rename a local branch; optionally retarget origin (push new + delete old). */
export function renameGitBranch(
  workspaceRoot: string,
  fromName: string,
  toName: string,
  options: {
    push?: boolean;
    deleteRemoteOld?: boolean;
  } & GitAuthOptions = {},
): GitMutationResult {
  const from = fromName.trim();
  const to = toName.trim();
  if (!from || !to) {
    return { ok: false, message: "Current and new branch names are required." };
  }
  if (from === to) {
    return { ok: true, branch: to, message: `Branch already named ${to}.` };
  }
  if (!BRANCH_NAME_RE.test(to)) {
    return { ok: false, message: "Branch name contains invalid characters." };
  }
  const defaultBranch = readGitDefaultBranch(workspaceRoot);
  if (defaultBranch && from === defaultBranch) {
    return {
      ok: false,
      message: "Cannot rename the default branch from the graph.",
    };
  }
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  const ensured = ensureLocalBranch(workspaceRoot, from, options);
  if (!ensured.ok) return ensured;

  const renamed = tryGit(workspaceRoot, ["branch", "-m", from, to]);
  if (!renamed.ok) return { ok: false, message: renamed.message };

  if (options.push === false) {
    return { ok: true, branch: to, message: `Renamed ${from} → ${to} locally.` };
  }

  const pushed = pushGitBranch(workspaceRoot, to, {
    accessToken: options.accessToken,
  });
  if (!pushed.ok) {
    return {
      ok: false,
      branch: to,
      message: `Renamed locally to '${to}', but push failed: ${pushed.message}`,
    };
  }

  let remoteNote = "";
  if (options.deleteRemoteOld !== false) {
    const deletedRemote = tryGit(
      workspaceRoot,
      ["push", "origin", "--delete", from],
      { accessToken: options.accessToken },
    );
    remoteNote = deletedRemote.ok
      ? ` Removed origin/${from}.`
      : ` (could not delete origin/${from}: ${deletedRemote.message})`;
  }

  return {
    ok: true,
    branch: to,
    message: `Renamed ${from} → ${to} and pushed to origin.${remoteNote}`,
  };
}

/** Delete a local branch; optionally delete origin/<name>. Will not delete default. */
export function deleteGitBranch(
  workspaceRoot: string,
  branch: string,
  options: {
    remote?: boolean;
    force?: boolean;
  } & GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  if (!name) return { ok: false, message: "Branch name is required." };
  const defaultBranch = readGitDefaultBranch(workspaceRoot) ?? "main";
  if (name === defaultBranch) {
    return { ok: false, message: "Cannot delete the default branch." };
  }
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  if (status.branch === name) {
    if (status.dirty) {
      return {
        ok: false,
        code: "WORKING_TREE_DIRTY",
        message:
          "Working tree is dirty. Commit or stash before deleting the current branch.",
      };
    }
    const switched = tryGit(workspaceRoot, ["checkout", defaultBranch]);
    if (!switched.ok) {
      return {
        ok: false,
        message: `Could not switch to ${defaultBranch} before delete: ${switched.message}`,
      };
    }
  }

  const local = tryGit(workspaceRoot, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${name}`,
  ]);
  if (local.ok) {
    const flag = options.force === false ? "-d" : "-D";
    const deleted = tryGit(workspaceRoot, ["branch", flag, name]);
    if (!deleted.ok) return { ok: false, message: deleted.message };
  }

  if (options.remote === false) {
    return {
      ok: true,
      branch: defaultBranch,
      message: local.ok
        ? `Deleted local branch ${name}.`
        : `No local branch ${name} to delete.`,
    };
  }

  const remoteDeleted = tryGit(
    workspaceRoot,
    ["push", "origin", "--delete", name],
    { accessToken: options.accessToken },
  );
  if (!remoteDeleted.ok && local.ok) {
    return {
      ok: true,
      branch: defaultBranch,
      message: `Deleted local ${name}, but remote delete failed: ${remoteDeleted.message}`,
    };
  }
  if (!remoteDeleted.ok && !local.ok) {
    return { ok: false, message: remoteDeleted.message };
  }
  return {
    ok: true,
    branch: defaultBranch,
    message: `Deleted ${name} locally and on origin.`,
  };
}

/**
 * Roll a feature branch tip back to another tip (default: repo default branch).
 * Optionally force-pushes with --force-with-lease.
 */
export function rollbackGitBranch(
  workspaceRoot: string,
  branch: string,
  options: {
    to?: string | undefined;
    mode?: "hard" | "mixed" | undefined;
    push?: boolean | undefined;
  } & GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  if (!name) return { ok: false, message: "Branch name is required." };
  const defaultBranch = readGitDefaultBranch(workspaceRoot) ?? "main";
  if (name === defaultBranch) {
    return {
      ok: false,
      message: "Cannot roll back the default branch from the graph.",
    };
  }
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  if (status.dirty) {
    return {
      ok: false,
      code: "WORKING_TREE_DIRTY",
      message:
        "Working tree is dirty. Commit or stash before rolling back a branch.",
    };
  }

  const ensured = ensureLocalBranch(workspaceRoot, name, options);
  if (!ensured.ok) return ensured;

  if (status.branch !== name) {
    const checked = tryGit(workspaceRoot, ["checkout", name]);
    if (!checked.ok) return { ok: false, message: checked.message };
  }

  const targetRef = options.to?.trim() || defaultBranch;
  const target = resolveBranchStartPoint(workspaceRoot, targetRef);
  const modeFlag = options.mode === "mixed" ? "--mixed" : "--hard";
  const reset = tryGit(workspaceRoot, ["reset", modeFlag, target]);
  if (!reset.ok) return { ok: false, message: reset.message };

  if (options.push === false) {
    return {
      ok: true,
      branch: name,
      message: `Reset ${name} to ${target} (${modeFlag.slice(2)}).`,
    };
  }

  const pushed = tryGit(
    workspaceRoot,
    ["push", "--force-with-lease", "origin", name],
    { accessToken: options.accessToken },
  );
  if (!pushed.ok) {
    return {
      ok: false,
      branch: name,
      message: `Reset ${name} to ${target} locally, but force-push failed: ${pushed.message}`,
    };
  }
  return {
    ok: true,
    branch: name,
    message: `Reset ${name} to ${target} and force-pushed to origin.`,
  };
}

/** Fast-forward pull of a branch from origin (no merge commit). */
export function pullGitBranch(
  workspaceRoot: string,
  branch: string,
  options: GitAuthOptions = {},
): GitMutationResult {
  const name = branch.trim();
  if (!name) return { ok: false, message: "Branch name is required." };
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  if (status.dirty) {
    return {
      ok: false,
      code: "WORKING_TREE_DIRTY",
      message:
        "Working tree is dirty. Commit or stash before pulling.",
    };
  }
  const ensured = ensureLocalBranch(workspaceRoot, name, options);
  if (!ensured.ok) return ensured;
  if (status.branch !== name) {
    const checked = tryGit(workspaceRoot, ["checkout", name]);
    if (!checked.ok) return { ok: false, message: checked.message };
  }
  const fetched = fetchGitRemote(workspaceRoot, options);
  if (!fetched.ok) return fetched;
  const pulled = tryGit(
    workspaceRoot,
    ["pull", "--ff-only", "origin", name],
    { accessToken: options.accessToken },
  );
  if (!pulled.ok) {
    return {
      ok: false,
      branch: name,
      message: pulled.message,
    };
  }
  return {
    ok: true,
    branch: name,
    message: `Pulled ${name} from origin (ff-only).`,
  };
}

/**
 * Safe history rewrite alternative: create a new revert commit and push.
 * Does not force-push.
 */
export function revertGitCommit(
  workspaceRoot: string,
  sha: string,
  options: { push?: boolean; noEdit?: boolean } & GitAuthOptions = {},
): GitMutationResult {
  const name = sha.trim();
  if (!name) return { ok: false, message: "Commit sha is required." };
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }
  if (status.dirty) {
    return {
      ok: false,
      code: "WORKING_TREE_DIRTY",
      message:
        "Working tree is dirty. Commit or stash before reverting.",
    };
  }
  if (!status.branch) {
    return { ok: false, message: "Detached HEAD — checkout a branch first." };
  }
  const args = ["revert", "--no-edit", name];
  const reverted = tryGit(workspaceRoot, args);
  if (!reverted.ok) {
    tryGit(workspaceRoot, ["revert", "--abort"]);
    return {
      ok: false,
      branch: status.branch,
      code: "MERGE_CONFLICT",
      message: `Revert failed (often conflicts): ${reverted.message}`,
    };
  }
  if (options.push === false) {
    return {
      ok: true,
      branch: status.branch,
      message: `Reverted ${name.slice(0, 12)} on ${status.branch}.`,
    };
  }
  const pushed = pushGitBranch(workspaceRoot, status.branch, {
    accessToken: options.accessToken,
  });
  if (!pushed.ok) {
    return {
      ok: false,
      branch: status.branch,
      message: `Reverted locally, but push failed: ${pushed.message}`,
    };
  }
  return {
    ok: true,
    branch: status.branch,
    message: `Reverted ${name.slice(0, 12)} and pushed ${status.branch}.`,
  };
}

/** Default tip-first window — matches contracts GITHUB_HISTORY_COMMIT_CAP. */
export const DEFAULT_GIT_COMMIT_LIST_LIMIT = 200;

export interface ListedGitCommit {
  sha: string;
  parentShas: string[];
  message: string;
  authorName?: string;
  authorEmail?: string;
  authoredAt?: string;
  additions?: number;
  deletions?: number;
}

const SHORTSTAT_RE =
  /^(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/u;

function parseShortstat(line: string): {
  additions?: number;
  deletions?: number;
} | null {
  const match = line.trim().match(SHORTSTAT_RE);
  if (!match) return null;
  const additions =
    match[2] !== undefined ? Number.parseInt(match[2], 10) : undefined;
  const deletions =
    match[3] !== undefined ? Number.parseInt(match[3], 10) : undefined;
  return {
    ...(typeof additions === "number" && Number.isFinite(additions)
      ? { additions }
      : {}),
    ...(typeof deletions === "number" && Number.isFinite(deletions)
      ? { deletions }
      : {}),
  };
}

export interface ListedGitCommitSet {
  commits: ListedGitCommit[];
  truncated: boolean;
  tips: string[];
}

/**
 * Tip-first commit ancestry via a single `git log` (parents + metadata).
 * Parents are authoritative git metadata — never invented.
 *
 * Uses one spawnSync instead of N× `git show` so Electron's main process
 * stays responsive while GitHub Graph loads.
 */
export function listGitCommits(
  workspaceRoot: string,
  options: {
    limit?: number | undefined;
    /** Branch / tip names; default: HEAD. */
    tips?: string[] | undefined;
    /** Only commits after this many days (git --since). */
    sinceDays?: number | undefined;
    /**
     * PR / fork window: `base...head` (reachable from head, not from base).
     * When set, replaces multi-tip listing.
     */
    range?: { base: string; head: string } | undefined;
    /**
     * Since merge-base with `forkBase` (default branch), list commits on tips.
     * Implemented as `forkBase...tip` for the first tip (or HEAD).
     */
    sinceForkBase?: string | undefined;
    /** Pass --first-parent to git log. */
    firstParentOnly?: boolean | undefined;
  } = {},
): ListedGitCommitSet {
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { commits: [], truncated: false, tips: [] };
  }
  const limit = Math.max(
    1,
    Math.min(5_000, options.limit ?? DEFAULT_GIT_COMMIT_LIST_LIMIT),
  );
  const tips =
    options.tips && options.tips.length > 0
      ? options.tips.map((tip) => tip.trim()).filter(Boolean)
      : [status.branch || "HEAD"];

  const args: string[] = [
    "log",
    `--max-count=${limit + 1}`,
    // sha, parents, author, email, date, body + shortstat after each \x1e record
    "--pretty=format:%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%B%x1e",
    "--shortstat",
  ];
  if (options.firstParentOnly) {
    args.push("--first-parent");
  }
  if (options.sinceDays && options.sinceDays > 0) {
    args.push(`--since=${options.sinceDays}.days`);
  }

  let revArgs: string[] = tips;
  if (options.range?.base && options.range.head) {
    revArgs = [`${options.range.base.trim()}...${options.range.head.trim()}`];
  } else if (options.sinceForkBase) {
    const head = tips[0] || status.branch || "HEAD";
    revArgs = [`${options.sinceForkBase.trim()}...${head}`];
  }

  // Field sep \x1f / record sep \x1e — one process for sha, parents, author, date, body.
  // Fetch one extra row to detect truncation.
  const result = tryGit(workspaceRoot, [...args, ...revArgs]);
  if (!result.ok) {
    return { commits: [], truncated: false, tips: revArgs };
  }
  const records = result.stdout.split("\x1e");
  const commits: ListedGitCommit[] = [];
  for (const record of records) {
    let body = record.replace(/^\n+/u, "").replace(/\n+$/u, "");
    if (!body) continue;

    // Shortstat for the previous commit is prepended to this chunk.
    const firstLineEnd = body.indexOf("\n");
    const firstLine =
      firstLineEnd === -1 ? body : body.slice(0, firstLineEnd);
    const shortstat = parseShortstat(firstLine);
    if (shortstat && commits.length > 0) {
      const prev = commits[commits.length - 1]!;
      if (shortstat.additions !== undefined) prev.additions = shortstat.additions;
      if (shortstat.deletions !== undefined) prev.deletions = shortstat.deletions;
      body =
        firstLineEnd === -1
          ? ""
          : body.slice(firstLineEnd + 1).replace(/^\n+/u, "");
      if (!body) continue;
    }

    const fields = body.split("\x1f");
    const sha = fields[0]?.trim() ?? "";
    if (!sha || !/^[0-9a-fA-F]{7,64}$/u.test(sha)) continue;
    const parentShas = (fields[1] ?? "")
      .trim()
      .split(/\s+/u)
      .filter(Boolean);
    const authorName = fields[2]?.trim() || undefined;
    const authorEmail = fields[3]?.trim() || undefined;
    const authoredAt = fields[4]?.trim() || undefined;
    const message = fields.slice(5).join("\x1f").trim() || "(empty)";
    commits.push({
      sha,
      parentShas,
      message,
      ...(authorName ? { authorName } : {}),
      ...(authorEmail ? { authorEmail } : {}),
      ...(authoredAt ? { authoredAt } : {}),
    });
  }

  const truncated = commits.length > limit;
  if (truncated) {
    commits.length = limit;
  }

  return { commits, truncated, tips: revArgs };
}

export interface GitCommitFileChange {
  path: string;
  status: string;
  additions?: number;
  deletions?: number;
  previousPath?: string;
}

export interface GitCommitDetailResult {
  ok: boolean;
  message: string;
  commit?: ListedGitCommit;
  files?: GitCommitFileChange[];
  patch?: string;
  patchTruncated?: boolean;
}

const COMMIT_PATCH_MAX_CHARS = 100_000;

/** Resolve one commit with file summary (+ truncated patch). */
export function getGitCommitShow(
  workspaceRoot: string,
  sha: string,
  options: {
    includePatch?: boolean | undefined;
    maxPatchChars?: number | undefined;
  } = {},
): GitCommitDetailResult {
  const name = sha.trim();
  if (!name) return { ok: false, message: "Commit sha is required." };
  const status = readGitRepositoryStatus(workspaceRoot);
  if (status.error && !status.branch) {
    return { ok: false, message: status.error };
  }

  const meta = tryGit(workspaceRoot, [
    "show",
    "-s",
    "--format=%H%n%P%n%an%n%ae%n%aI%n%B",
    name,
  ]);
  if (!meta.ok) return { ok: false, message: meta.message };
  const metaLines = meta.stdout.replace(/\n$/u, "").split("\n");
  const fullSha = metaLines[0]?.trim() ?? name;
  const parentShas = (metaLines[1]?.trim() ?? "")
    .split(/\s+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  const authorName = metaLines[2]?.trim() || undefined;
  const authorEmail = metaLines[3]?.trim() || undefined;
  const authoredAt = metaLines[4]?.trim() || undefined;
  const message = metaLines.slice(5).join("\n").trim() || "(empty)";

  const files: GitCommitFileChange[] = [];
  const nameStatus = tryGit(workspaceRoot, [
    "diff-tree",
    "--no-commit-id",
    "--name-status",
    "-r",
    "-M",
    fullSha,
  ]);
  const stats = tryGit(workspaceRoot, [
    "diff-tree",
    "--no-commit-id",
    "--numstat",
    "-r",
    "-M",
    fullSha,
  ]);
  const statusByPath = new Map<
    string,
    { status: string; previousPath?: string | undefined }
  >();
  if (nameStatus.ok) {
    for (const line of nameStatus.stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\t/u);
      const code = parts[0] ?? "M";
      if (code.startsWith("R") && parts.length >= 3 && parts[1] && parts[2]) {
        statusByPath.set(parts[2], {
          status: "renamed",
          previousPath: parts[1],
        });
      } else if (code.startsWith("C") && parts.length >= 3 && parts[1] && parts[2]) {
        statusByPath.set(parts[2], {
          status: "copied",
          previousPath: parts[1],
        });
      } else if (parts[1]) {
        const map: Record<string, string> = {
          A: "added",
          M: "modified",
          D: "deleted",
          T: "typechange",
        };
        statusByPath.set(parts[1], {
          status: map[code[0] ?? ""] ?? code,
        });
      }
    }
  }
  if (stats.ok) {
    for (const line of stats.stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\t/u);
      if (parts.length < 3) continue;
      const additions =
        parts[0] === "-" ? undefined : Number.parseInt(parts[0]!, 10);
      const deletions =
        parts[1] === "-" ? undefined : Number.parseInt(parts[1]!, 10);
      const path = parts[2]!;
      const mapped = statusByPath.get(path) ?? { status: "modified" };
      const finiteAdditions =
        typeof additions === "number" && Number.isFinite(additions)
          ? additions
          : undefined;
      const finiteDeletions =
        typeof deletions === "number" && Number.isFinite(deletions)
          ? deletions
          : undefined;
      files.push({
        path,
        status: mapped.status,
        ...(finiteAdditions !== undefined ? { additions: finiteAdditions } : {}),
        ...(finiteDeletions !== undefined ? { deletions: finiteDeletions } : {}),
        ...(mapped.previousPath ? { previousPath: mapped.previousPath } : {}),
      });
      statusByPath.delete(path);
    }
  }
  for (const [path, mapped] of statusByPath) {
    files.push({
      path,
      status: mapped.status,
      ...(mapped.previousPath ? { previousPath: mapped.previousPath } : {}),
    });
  }

  let patch: string | undefined;
  let patchTruncated = false;
  if (options.includePatch !== false) {
    const maxChars = options.maxPatchChars ?? COMMIT_PATCH_MAX_CHARS;
    const patchResult = tryGit(workspaceRoot, [
      "show",
      "--format=",
      "--patch",
      "--no-color",
      fullSha,
    ]);
    if (patchResult.ok) {
      const truncated = truncateDiff(patchResult.stdout, maxChars);
      patch = truncated.diff;
      patchTruncated = truncated.disposition === "truncated";
    }
  }

  let additionsSum = 0;
  let deletionsSum = 0;
  let hasStats = false;
  for (const file of files) {
    if (typeof file.additions === "number") {
      additionsSum += file.additions;
      hasStats = true;
    }
    if (typeof file.deletions === "number") {
      deletionsSum += file.deletions;
      hasStats = true;
    }
  }

  return {
    ok: true,
    message: `Loaded commit ${fullSha.slice(0, 12)}.`,
    commit: {
      sha: fullSha,
      parentShas,
      message,
      ...(authorName ? { authorName } : {}),
      ...(authorEmail ? { authorEmail } : {}),
      ...(authoredAt ? { authoredAt } : {}),
      ...(hasStats
        ? { additions: additionsSum, deletions: deletionsSum }
        : {}),
    },
    files,
    ...(patch !== undefined ? { patch, patchTruncated } : {}),
  };
}

export function githubHttpsUrlFromRemote(remoteUrl: string | undefined): string | undefined {
  if (!remoteUrl) return undefined;
  const trimmed = remoteUrl.trim().replace(/\.git$/i, "");
  const ssh = trimmed.match(/^git@github\.com:(.+)$/i);
  if (ssh?.[1]) return `https://github.com/${ssh[1]}`;
  const https = trimmed.match(/^https?:\/\/(?:www\.)?github\.com\/(.+)$/i);
  if (https?.[1]) return `https://github.com/${https[1]}`;
  return undefined;
}

export interface ListedPullRequest {
  number: number;
  title: string;
  url: string;
  headRef: string;
  baseRef: string;
  state: "open" | "closed" | "merged";
  /** Fork/head owner when the list source provides it (REST head.repo.owner). */
  headOwner?: string;
  /** Head commit SHA when the list source provides it. */
  headSha?: string;
}

export type GithubApiOptions = {
  accessToken?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
};

async function listGithubPullRequestsViaGh(workspaceRoot: string): Promise<{
  available: boolean;
  pullRequests: ListedPullRequest[];
  message?: string;
}> {
  const result = await runGhAsync(workspaceRoot, [
    "pr",
    "list",
    "--state",
    "open",
    "--json",
    "number,title,url,headRefName,baseRefName,state,headRepositoryOwner,headRefOid",
    "--limit",
    "50",
  ]);
  if (!result.ok) {
    return {
      available: false,
      pullRequests: [],
      message: (
        result.timedOut
          ? "GitHub CLI timed out listing pull requests."
          : result.message || "gh unavailable"
      ).trim(),
    };
  }
  try {
    const raw = JSON.parse(result.stdout || "[]") as Array<{
      number: number;
      title: string;
      url: string;
      headRefName: string;
      baseRefName: string;
      state?: string;
      headRepositoryOwner?: { login?: string } | string | null;
      headRefOid?: string | null;
    }>;
    return {
      available: true,
      pullRequests: raw.map((item) => {
        const ownerRaw = item.headRepositoryOwner;
        const headOwner =
          typeof ownerRaw === "string"
            ? ownerRaw.trim()
            : ownerRaw && typeof ownerRaw === "object" && ownerRaw.login
              ? ownerRaw.login.trim()
              : undefined;
        const headSha =
          typeof item.headRefOid === "string" && item.headRefOid.trim()
            ? item.headRefOid.trim()
            : undefined;
        return {
          number: item.number,
          title: item.title,
          url: item.url,
          headRef: item.headRefName,
          baseRef: item.baseRefName,
          state: "open" as const,
          ...(headOwner ? { headOwner } : {}),
          ...(headSha ? { headSha } : {}),
        };
      }),
    };
  } catch (error) {
    return {
      available: false,
      pullRequests: [],
      message: error instanceof Error ? error.message : "Failed to parse gh output",
    };
  }
}

export async function listGithubPullRequests(
  workspaceRoot: string,
  options: GithubApiOptions = {},
): Promise<{
  available: boolean;
  pullRequests: ListedPullRequest[];
  message?: string;
}> {
  if (options.accessToken) {
    const remoteUrl = readGitRemoteUrl(workspaceRoot);
    const {
      parseGithubOwnerRepo,
      listPullRequestsViaRest,
    } = await import("./github-auth/github-rest.js");
    const parsed = parseGithubOwnerRepo(remoteUrl);
    if (parsed) {
      return listPullRequestsViaRest(
        parsed.owner,
        parsed.repo,
        options.accessToken,
        options.fetchImpl,
      );
    }
    return {
      available: false,
      pullRequests: [],
      message:
        "Signed in with GitHub, but could not parse owner/repo from the git remote. Sign in with GitHub still helps once a GitHub remote is set.",
    };
  }
  const viaGh = await listGithubPullRequestsViaGh(workspaceRoot);
  if (!viaGh.available) {
    return {
      ...viaGh,
      message:
        viaGh.message ||
        "GitHub CLI unavailable. Sign in with GitHub in Settings to use the API.",
    };
  }
  return viaGh;
}

export async function listGithubRemoteBranchNames(
  workspaceRoot: string,
  options: GithubApiOptions = {},
): Promise<{ available: boolean; branches: string[]; message?: string }> {
  if (!options.accessToken) {
    return { available: false, branches: [], message: "GitHub auth required" };
  }
  const remoteUrl = readGitRemoteUrl(workspaceRoot);
  const { parseGithubOwnerRepo, listBranchesViaRest } = await import(
    "./github-auth/github-rest.js"
  );
  const parsed = parseGithubOwnerRepo(remoteUrl);
  if (!parsed) {
    return {
      available: false,
      branches: [],
      message: "Could not parse GitHub owner/repo from the git remote.",
    };
  }
  return listBranchesViaRest(
    parsed.owner,
    parsed.repo,
    options.accessToken,
    options.fetchImpl,
  );
}

export async function createGithubPullRequest(
  workspaceRoot: string,
  input: { title: string; head?: string; base?: string; body?: string },
  options: GithubApiOptions & { pushHead?: boolean } = {},
): Promise<{ ok: boolean; url?: string; number?: number; message: string }> {
  const status = readGitRepositoryStatus(workspaceRoot);
  const head = input.head ?? status.branch ?? undefined;
  const base = input.base ?? readGitDefaultBranch(workspaceRoot) ?? undefined;
  if (!head || !base) {
    return {
      ok: false,
      message: "PR create requires head and base branch names.",
    };
  }

  // Local heads: push first. Remote-only heads: ensure origin ref exists (already on GitHub).
  if (options.pushHead !== false) {
    const localHead = tryGit(workspaceRoot, [
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${head}`,
    ]);
    if (localHead.ok) {
      const pushed = pushGitBranch(workspaceRoot, head, {
        accessToken: options.accessToken,
      });
      if (!pushed.ok) {
        return {
          ok: false,
          message: `Push ${head} before creating a PR: ${pushed.message}`,
        };
      }
    } else {
      const ensured = ensureRemoteTrackingBranch(workspaceRoot, head, {
        accessToken: options.accessToken,
      });
      if (!ensured.ok) {
        return {
          ok: false,
          message: `Head '${head}' is not local and could not be found on origin: ${ensured.message}`,
        };
      }
    }
  }

  if (options.accessToken) {
    const remoteUrl = readGitRemoteUrl(workspaceRoot);
    const {
      parseGithubOwnerRepo,
      createPullRequestViaRest,
    } = await import("./github-auth/github-rest.js");
    const parsed = parseGithubOwnerRepo(remoteUrl);
    if (!parsed) {
      return {
        ok: false,
        message: "Could not parse GitHub owner/repo from the git remote.",
      };
    }
    return createPullRequestViaRest(
      parsed.owner,
      parsed.repo,
      options.accessToken,
      {
        title: input.title,
        head,
        base,
        ...(input.body ? { body: input.body } : {}),
      },
      options.fetchImpl,
    );
  }

  const args = ["pr", "create", "--title", input.title, "--fill", "--head", head, "--base", base];
  if (input.body) args.push("--body", input.body);
  const result = await runGhAsync(workspaceRoot, args);
  if (!result.ok) {
    return {
      ok: false,
      message: (
        result.timedOut
          ? "GitHub CLI timed out creating the pull request. Sign in with GitHub in Settings to use the API."
          : result.message ||
            "gh pr create failed. Sign in with GitHub in Settings to use the API."
      ).trim(),
    };
  }
  const output = (result.stdout || "").trim();
  const urlMatch = output.match(/https:\/\/github\.com\/\S+/);
  const url = urlMatch?.[0];
  return {
    ok: true,
    ...(url ? { url } : {}),
    message: output || "Pull request created.",
  };
}

export async function mergeGithubPullRequest(
  workspaceRoot: string,
  number: number,
  options: GithubApiOptions & {
    mergeMethod?: "merge" | "squash" | "rebase";
  } = {},
): Promise<{ ok: boolean; sha?: string; message: string }> {
  if (!options.accessToken) {
    return {
      ok: false,
      message: "Sign in with GitHub to merge pull requests.",
    };
  }
  const remoteUrl = readGitRemoteUrl(workspaceRoot);
  const { parseGithubOwnerRepo, mergePullRequestViaRest } = await import(
    "./github-auth/github-rest.js"
  );
  const parsed = parseGithubOwnerRepo(remoteUrl);
  if (!parsed) {
    return {
      ok: false,
      message: "Could not parse GitHub owner/repo from the git remote.",
    };
  }
  return mergePullRequestViaRest(
    parsed.owner,
    parsed.repo,
    options.accessToken,
    number,
    { mergeMethod: options.mergeMethod ?? "squash" },
    options.fetchImpl,
  );
}

export async function closeGithubPullRequest(
  workspaceRoot: string,
  number: number,
  options: GithubApiOptions = {},
): Promise<{ ok: boolean; url?: string; message: string }> {
  if (!options.accessToken) {
    return {
      ok: false,
      message: "Sign in with GitHub to close pull requests.",
    };
  }
  const remoteUrl = readGitRemoteUrl(workspaceRoot);
  const { parseGithubOwnerRepo, updatePullRequestViaRest } = await import(
    "./github-auth/github-rest.js"
  );
  const parsed = parseGithubOwnerRepo(remoteUrl);
  if (!parsed) {
    return {
      ok: false,
      message: "Could not parse GitHub owner/repo from the git remote.",
    };
  }
  return updatePullRequestViaRest(
    parsed.owner,
    parsed.repo,
    options.accessToken,
    number,
    { state: "closed" },
    options.fetchImpl,
  );
}

export async function listGithubIssues(
  workspaceRoot: string,
  options: GithubApiOptions = {},
): Promise<{
  available: boolean;
  issues: Array<{
    number: number;
    title: string;
    url: string;
    state: "open" | "closed";
  }>;
  message?: string;
}> {
  if (!options.accessToken) {
    return {
      available: false,
      issues: [],
      message: "Sign in with GitHub to list issues.",
    };
  }
  const remoteUrl = readGitRemoteUrl(workspaceRoot);
  const { parseGithubOwnerRepo, listIssuesViaRest } = await import(
    "./github-auth/github-rest.js"
  );
  const parsed = parseGithubOwnerRepo(remoteUrl);
  if (!parsed) {
    return {
      available: false,
      issues: [],
      message: "Could not parse GitHub owner/repo from the git remote.",
    };
  }
  return listIssuesViaRest(
    parsed.owner,
    parsed.repo,
    options.accessToken,
    options.fetchImpl,
  );
}

export async function createGithubIssue(
  workspaceRoot: string,
  input: { title: string; body?: string },
  options: GithubApiOptions = {},
): Promise<{
  ok: boolean;
  number?: number;
  url?: string;
  message: string;
}> {
  if (!options.accessToken) {
    return {
      ok: false,
      message: "Sign in with GitHub to create issues.",
    };
  }
  const remoteUrl = readGitRemoteUrl(workspaceRoot);
  const { parseGithubOwnerRepo, createIssueViaRest } = await import(
    "./github-auth/github-rest.js"
  );
  const parsed = parseGithubOwnerRepo(remoteUrl);
  if (!parsed) {
    return {
      ok: false,
      message: "Could not parse GitHub owner/repo from the git remote.",
    };
  }
  return createIssueViaRest(
    parsed.owner,
    parsed.repo,
    options.accessToken,
    input,
    options.fetchImpl,
  );
}

export async function listGithubCommitCheckRuns(
  workspaceRoot: string,
  sha: string,
  options: GithubApiOptions = {},
): Promise<{
  available: boolean;
  checkRuns: Array<{
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    htmlUrl?: string;
  }>;
  message?: string;
}> {
  if (!options.accessToken) {
    return {
      available: false,
      checkRuns: [],
      message: "Sign in with GitHub to load CI checks.",
    };
  }
  const remoteUrl = readGitRemoteUrl(workspaceRoot);
  const { parseGithubOwnerRepo, listCommitCheckRunsViaRest } = await import(
    "./github-auth/github-rest.js"
  );
  const parsed = parseGithubOwnerRepo(remoteUrl);
  if (!parsed) {
    return {
      available: false,
      checkRuns: [],
      message: "Could not parse GitHub owner/repo from the git remote.",
    };
  }
  return listCommitCheckRunsViaRest(
    parsed.owner,
    parsed.repo,
    options.accessToken,
    sha,
    options.fetchImpl,
  );
}
