/**
 * Milestone X1-C — Turn-Level Git Checkpoint Time-Machine & Live Mid-Run
 * Steering Queue.
 *
 * TurnCheckpointManager captures lightweight, non-polluting git snapshots
 * before mutating turns using `git stash create` (or a temporary
 * `GIT_INDEX_FILE` + `write-tree` fallback for untracked files). Zero commits
 * and zero stash entries appear in the user's `git log` / `git stash list`.
 *
 * LiveSteeringQueue is an async-safe FIFO that prioritizes urgent mid-run
 * redirection instructions for injection after the current tool call.
 */

import { randomBytes } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  unlinkSync,
  lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TurnCheckpointRecord {
  checkpointId: string;
  turn: number;
  label: string;
  /** Git tree SHA (or peel of stash-create commit-ish). */
  treeSha: string;
  /** Optional commit-ish from `git stash create` (not listed in stash list). */
  stashCommitSha?: string;
  timestamp: string;
  changedFiles: string[];
}

export interface RestoreCheckpointResult {
  checkpointId: string;
  treeSha: string;
  restoredFiles: string[];
  removedFiles: string[];
  /** Confirms HEAD was not moved. */
  headUnchanged: boolean;
}

export interface CheckpointDiffResult {
  fromId: string;
  toId: string;
  fromTreeSha: string;
  toTreeSha: string;
  /** Unified diff between the two trees. */
  unifiedDiff: string;
  changedFiles: string[];
}

export type SteeringPriority = "normal" | "urgent";

export interface SteeringInstruction {
  id: string;
  text: string;
  priority: SteeringPriority;
  timestamp: string;
}

export interface DrainedSteering {
  directives: string[];
  items: SteeringInstruction[];
  urgentCount: number;
  normalCount: number;
}

export type SteeringAckCallback = (item: SteeringInstruction) => void;

export class TurnCheckpointError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "TurnCheckpointError";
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

function requireGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  const result = runGit(cwd, args, env);
  if (!result.ok) {
    throw new TurnCheckpointError(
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
    throw new TurnCheckpointError(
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
  const dir = mkdtempSync(join(tmpdir(), "pos-x1c-ckpt-"));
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
    // Format: XY PATH or XY ORIG -> PATH for renames
    const rest = line.slice(3);
    if (rest.includes(" -> ")) {
      const parts = rest.split(" -> ");
      const to = parts[parts.length - 1]?.trim();
      if (to) files.push(to.replace(/\\/gu, "/"));
    } else {
      files.push(rest.trim().replace(/\\/gu, "/"));
    }
  }
  return [...new Set(files)].sort();
}

/**
 * Capture a tree SHA of the current worktree without polluting stash list or
 * git log. Prefer `git stash create` when the working tree has tracked
 * changes; always fall through to a temp-index write-tree so untracked files
 * are included.
 */
function captureTreeSnapshot(root: string): {
  treeSha: string;
  stashCommitSha?: string;
} {
  // Best-effort stash create (creates a dangling commit, NOT a stash entry).
  let stashCommitSha: string | undefined;
  const stash = runGit(root, ["stash", "create"]);
  if (stash.ok && stash.stdout) {
    stashCommitSha = stash.stdout;
  }

  // Always also write a full tree via temp index so untracked files are covered.
  // This never touches the real index or HEAD.
  const treeSha = withTempIndex((indexFile) => {
    const env = { GIT_INDEX_FILE: indexFile };
    const head = readHead(root);
    if (head !== "UNBORN") {
      runGit(root, ["read-tree", "HEAD"], env);
    }
    // Stage everything into the shadow index only (respects .gitignore).
    requireGit(root, ["add", "-A", "--", "."], env);
    return requireGit(root, ["write-tree"], env);
  });

  return { treeSha, ...(stashCommitSha ? { stashCommitSha } : {}) };
}

/**
 * Restore worktree to match a tree SHA without moving HEAD or rewriting the
 * real index. Uses a temporary `GIT_INDEX_FILE` + `read-tree` +
 * `checkout-index -a -f`, then deletes files absent from the checkpoint tree.
 */
function restoreWorktreeToTree(
  root: string,
  treeSha: string,
): { restoredFiles: string[]; removedFiles: string[] } {
  const snapshotFiles = new Set(listTreeFiles(root, treeSha));
  const beforeFiles = walkWorktreeFiles(root);

  withTempIndex((indexFile) => {
    const env = { GIT_INDEX_FILE: indexFile };
    requireGit(root, ["read-tree", treeSha], env);
    // Force-write every blob from the shadow index into the worktree.
    requireGit(root, ["checkout-index", "-a", "-f"], env);
  });

  const restoredFiles = [...snapshotFiles].sort();

  // Remove files present in the worktree but absent from the checkpoint tree.
  const removedFiles: string[] = [];
  for (const rel of beforeFiles) {
    if (snapshotFiles.has(rel)) continue;
    const abs = join(root, rel);
    try {
      unlinkSync(abs);
      removedFiles.push(rel);
    } catch {
      // ignore
    }
  }
  // Also catch files created between beforeFiles snapshot and now.
  for (const rel of walkWorktreeFiles(root)) {
    if (snapshotFiles.has(rel) || removedFiles.includes(rel)) continue;
    try {
      unlinkSync(join(root, rel));
      removedFiles.push(rel);
    } catch {
      // ignore
    }
  }

  return {
    restoredFiles,
    removedFiles: [...new Set(removedFiles)].sort(),
  };
}

function newCheckpointId(turn: number): string {
  return `ckpt_t${turn}_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

// ---------------------------------------------------------------------------
// TurnCheckpointManager
// ---------------------------------------------------------------------------

export interface TurnCheckpointManagerOptions {
  workspaceRoot: string;
}

/**
 * Per-run turn-level git time-machine. Snapshots do not appear in `git log`
 * or `git stash list`.
 */
export class TurnCheckpointManager {
  private readonly root: string;
  private readonly byId = new Map<string, TurnCheckpointRecord>();
  private readonly order: string[] = [];

  constructor(options: TurnCheckpointManagerOptions) {
    this.root = ensureGitRepo(options.workspaceRoot);
  }

  get workspaceRoot(): string {
    return this.root;
  }

  list(): readonly TurnCheckpointRecord[] {
    return this.order
      .map((id) => this.byId.get(id))
      .filter((r): r is TurnCheckpointRecord => r !== undefined);
  }

  get(checkpointId: string): TurnCheckpointRecord | undefined {
    return this.byId.get(checkpointId);
  }

  /**
   * Create a lightweight snapshot before a mutating turn. Does not create
   * commits or stash stack entries.
   */
  createCheckpoint(input: {
    turn: number;
    label?: string;
  }): TurnCheckpointRecord {
    const headBefore = readHead(this.root);
    const changedFiles = listChangedFilesPorcelain(this.root);
    const snap = captureTreeSnapshot(this.root);
    const headAfter = readHead(this.root);
    if (headBefore !== headAfter) {
      throw new TurnCheckpointError(
        "head_mutated",
        "Checkpoint capture unexpectedly moved HEAD",
      );
    }

    // Sanity: stash list and log must not gain entries from our capture.
    // (We do not assert emptiness — the repo may already have history/stashes;
    // we only ensure we did not push a new stash ref.)

    const checkpointId = newCheckpointId(input.turn);
    const record: TurnCheckpointRecord = {
      checkpointId,
      turn: input.turn,
      label: input.label ?? `turn-${input.turn}`,
      treeSha: snap.treeSha,
      ...(snap.stashCommitSha ? { stashCommitSha: snap.stashCommitSha } : {}),
      timestamp: new Date().toISOString(),
      changedFiles,
    };
    this.byId.set(checkpointId, record);
    this.order.push(checkpointId);
    return record;
  }

  /**
   * Restore the working tree to the exact turn snapshot without touching
   * branch history (HEAD stays put; no new commits).
   */
  restoreCheckpoint(checkpointId: string): RestoreCheckpointResult {
    const record = this.byId.get(checkpointId);
    if (!record) {
      throw new TurnCheckpointError(
        "not_found",
        `Checkpoint '${checkpointId}' not found`,
      );
    }
    const headBefore = readHead(this.root);
    const { restoredFiles, removedFiles } = restoreWorktreeToTree(
      this.root,
      record.treeSha,
    );
    const headAfter = readHead(this.root);
    return {
      checkpointId,
      treeSha: record.treeSha,
      restoredFiles,
      removedFiles,
      headUnchanged: headBefore === headAfter,
    };
  }

  /**
   * Unified diff between any two recorded checkpoints.
   */
  diffBetweenCheckpoints(
    fromId: string,
    toId: string,
  ): CheckpointDiffResult {
    const from = this.byId.get(fromId);
    const to = this.byId.get(toId);
    if (!from) {
      throw new TurnCheckpointError(
        "not_found",
        `Checkpoint '${fromId}' not found`,
      );
    }
    if (!to) {
      throw new TurnCheckpointError(
        "not_found",
        `Checkpoint '${toId}' not found`,
      );
    }

    const unifiedDiff = requireGit(this.root, [
      "diff",
      "--no-color",
      "--find-renames",
      from.treeSha,
      to.treeSha,
    ]);

    const nameOnly = requireGit(this.root, [
      "diff",
      "--name-only",
      "--find-renames",
      from.treeSha,
      to.treeSha,
    ]);
    const changedFiles = nameOnly
      ? nameOnly
          .split("\n")
          .map((p) => p.trim())
          .filter(Boolean)
          .sort()
      : [];

    return {
      fromId,
      toId,
      fromTreeSha: from.treeSha,
      toTreeSha: to.treeSha,
      unifiedDiff,
      changedFiles,
    };
  }
}

export function createTurnCheckpointManager(
  workspaceRoot: string,
): TurnCheckpointManager {
  return new TurnCheckpointManager({ workspaceRoot });
}

// ---------------------------------------------------------------------------
// LiveSteeringQueue
// ---------------------------------------------------------------------------

/**
 * Async-safe FIFO steering queue. Urgent items drain first (stable among
 * same priority by enqueue order). `drainForNextStep` formats directives for
 * injection after the current tool call and acknowledges via callback.
 */
export class LiveSteeringQueue {
  private readonly normal: SteeringInstruction[] = [];
  private readonly urgent: SteeringInstruction[] = [];
  private readonly ackListeners = new Set<SteeringAckCallback>();
  /** Simple mutex via promise chain for async-safe enqueue/drain. */
  private chain: Promise<void> = Promise.resolve();

  onAcknowledge(cb: SteeringAckCallback): () => void {
    this.ackListeners.add(cb);
    return () => {
      this.ackListeners.delete(cb);
    };
  }

  size(): number {
    return this.normal.length + this.urgent.length;
  }

  peek(): readonly SteeringInstruction[] {
    return [...this.urgent, ...this.normal];
  }

  private runExclusive<T>(fn: () => T): Promise<T> {
    const run = this.chain.then(() => fn());
    // Prevent unhandled rejection from breaking the chain.
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Enqueue a mid-run redirection instruction. Safe to call concurrently.
   */
  enqueue(
    input: {
      id: string;
      text: string;
      priority?: SteeringPriority;
      timestamp?: string;
    },
  ): Promise<SteeringInstruction> {
    return this.runExclusive(() => {
      const item: SteeringInstruction = {
        id: input.id,
        text: input.text,
        priority: input.priority ?? "normal",
        timestamp: input.timestamp ?? new Date().toISOString(),
      };
      if (item.priority === "urgent") {
        this.urgent.push(item);
      } else {
        this.normal.push(item);
      }
      return item;
    });
  }

  /**
   * Synchronous enqueue for callers that already serialize access.
   */
  enqueueSync(input: {
    id: string;
    text: string;
    priority?: SteeringPriority;
    timestamp?: string;
  }): SteeringInstruction {
    const item: SteeringInstruction = {
      id: input.id,
      text: input.text,
      priority: input.priority ?? "normal",
      timestamp: input.timestamp ?? new Date().toISOString(),
    };
    if (item.priority === "urgent") {
      this.urgent.push(item);
    } else {
      this.normal.push(item);
    }
    return item;
  }

  /**
   * Drain all pending instructions (urgent first) into formatted directives
   * for immediate injection after the current tool call. Acknowledges each
   * item via registered callbacks / returned items.
   */
  drainForNextStep(): DrainedSteering {
    const items = [...this.urgent.splice(0), ...this.normal.splice(0)];
    const urgentCount = items.filter((i) => i.priority === "urgent").length;
    const normalCount = items.length - urgentCount;
    const directives = items.map((item) => formatSteeringDirective(item));
    for (const item of items) {
      for (const cb of this.ackListeners) {
        try {
          cb(item);
        } catch {
          // listener errors must not break the drain
        }
      }
    }
    return { directives, items, urgentCount, normalCount };
  }

  async drainForNextStepAsync(): Promise<DrainedSteering> {
    return this.runExclusive(() => this.drainForNextStep());
  }
}

export function formatSteeringDirective(item: SteeringInstruction): string {
  const tag = item.priority === "urgent" ? "URGENT" : "STEER";
  return `[${tag} mid-run steering id=${item.id}] ${item.text}`;
}

export function createLiveSteeringQueue(): LiveSteeringQueue {
  return new LiveSteeringQueue();
}
