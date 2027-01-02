/**
 * X2-C — Multi-Task Background Worktree Queue.
 *
 * Manages concurrent background tasks with configurable `maxConcurrency`,
 * per-task isolated git worktree binding, file-overlap / merge-conflict
 * pre-check (`predictConflicts`), JSON state persistence
 * (`.projectos/worktree-queue.json`), cancel/retry lifecycle, and event
 * callbacks.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  createManagedWorktree,
  newId,
  predictConflicts,
  removeManagedWorktree,
  type ManagedWorktree,
  WorktreeOrchestratorError,
} from "./git-utils.js";

export { predictConflicts } from "./git-utils.js";

export type QueueTaskStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface QueueTaskRecord {
  id: string;
  title: string;
  /** Workspace-relative ownership prefixes used for conflict pre-check. */
  ownedPaths: string[];
  status: QueueTaskStatus;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  updatedAt: string;
  worktreePath?: string;
  branch?: string;
  baseCommit?: string;
  error?: string;
  resultSummary?: string;
}

export interface WorktreeQueueState {
  version: "0.1.0";
  maxConcurrency: number;
  tasks: QueueTaskRecord[];
}

export interface EnqueueTaskInput {
  id?: string;
  title: string;
  ownedPaths: string[];
  maxAttempts?: number;
}

export interface TaskRunContext {
  task: QueueTaskRecord;
  workspaceDir: string;
  worktree: ManagedWorktree;
  signal: AbortSignal;
}

export interface WorktreeTaskQueueEvents {
  onEnqueue?: (task: QueueTaskRecord) => void;
  onStart?: (task: QueueTaskRecord) => void;
  onComplete?: (task: QueueTaskRecord) => void;
  onFail?: (task: QueueTaskRecord, error: string) => void;
  onCancel?: (task: QueueTaskRecord) => void;
  onRetry?: (task: QueueTaskRecord) => void;
  onConflict?: (
    task: QueueTaskRecord,
    conflicts: string[],
    blockingTaskId: string,
  ) => void;
}

export interface WorktreeTaskQueueOptions {
  repoRoot: string;
  maxConcurrency?: number;
  /** Defaults to `<repoRoot>/.projectos/worktree-queue.json`. */
  statePath?: string;
  /** Parent directory for per-task worktrees. Defaults under `.projectos/worktree-queue/`. */
  worktreeRoot?: string;
  baseRef?: string;
  runTask: (ctx: TaskRunContext) => Promise<string | void>;
  events?: WorktreeTaskQueueEvents;
  /**
   * When true (default), refuse to start a task whose ownedPaths overlap an
   * already running / queued task (`predictConflicts`).
   */
  blockOnPredictedConflicts?: boolean;
}

const STATE_VERSION = "0.1.0" as const;
const DEFAULT_MAX_CONCURRENCY = 2;
const DEFAULT_MAX_ATTEMPTS = 1;

function nowIso(): string {
  return new Date().toISOString();
}

function defaultStatePath(repoRoot: string): string {
  return join(repoRoot, ".projectos", "worktree-queue.json");
}

function defaultWorktreeRoot(repoRoot: string): string {
  return join(repoRoot, ".projectos", "worktree-queue");
}

function normalizeOwnedPaths(paths: readonly string[]): string[] {
  if (!paths.length) {
    throw new WorktreeOrchestratorError(
      "owned_paths_required",
      "ownedPaths must declare at least one ownership boundary",
    );
  }
  const normalized = paths.map((p) =>
    p.replace(/\\/gu, "/").replace(/^\.\/+/u, "").replace(/^\/+/u, ""),
  );
  for (const value of normalized) {
    if (!value || value.split("/").includes("..") || value.startsWith("/")) {
      throw new WorktreeOrchestratorError(
        "invalid_owned_path",
        `ownedPaths entry must be workspace-relative: '${value}'`,
      );
    }
  }
  return [...new Set(normalized)].sort();
}

function emptyState(maxConcurrency: number): WorktreeQueueState {
  return {
    version: STATE_VERSION,
    maxConcurrency,
    tasks: [],
  };
}

export function loadQueueState(statePath: string, maxConcurrency: number): WorktreeQueueState {
  if (!existsSync(statePath)) {
    return emptyState(maxConcurrency);
  }
  try {
    const raw = JSON.parse(readFileSync(statePath, "utf8")) as WorktreeQueueState;
    if (raw?.version !== STATE_VERSION || !Array.isArray(raw.tasks)) {
      return emptyState(maxConcurrency);
    }
    return {
      version: STATE_VERSION,
      maxConcurrency: raw.maxConcurrency || maxConcurrency,
      tasks: raw.tasks,
    };
  } catch {
    return emptyState(maxConcurrency);
  }
}

export function saveQueueState(statePath: string, state: WorktreeQueueState): void {
  mkdirSync(dirname(statePath), { recursive: true });
  const tmp = `${statePath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  renameSync(tmp, statePath);
}

/**
 * Background multi-task queue with isolated git worktrees and conflict pre-check.
 */
export class WorktreeTaskQueue {
  private readonly repoRoot: string;
  private readonly statePath: string;
  private readonly worktreeRoot: string;
  private readonly baseRef: string | undefined;
  private readonly runTask: WorktreeTaskQueueOptions["runTask"];
  private readonly events: WorktreeTaskQueueEvents;
  private readonly blockOnPredictedConflicts: boolean;
  private maxConcurrency: number;
  private state: WorktreeQueueState;
  private readonly controllers = new Map<string, AbortController>();
  private readonly activeWorktrees = new Map<string, ManagedWorktree>();
  private pumping = false;
  private closed = false;

  constructor(options: WorktreeTaskQueueOptions) {
    this.repoRoot = resolve(options.repoRoot);
    this.statePath = options.statePath ?? defaultStatePath(this.repoRoot);
    this.worktreeRoot = options.worktreeRoot ?? defaultWorktreeRoot(this.repoRoot);
    this.baseRef = options.baseRef;
    this.runTask = options.runTask;
    this.events = options.events ?? {};
    this.blockOnPredictedConflicts = options.blockOnPredictedConflicts !== false;
    this.maxConcurrency = Math.max(
      1,
      Math.floor(options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY),
    );
    this.state = loadQueueState(this.statePath, this.maxConcurrency);
    this.state.maxConcurrency = this.maxConcurrency;
    // Recover: running tasks from a crashed process become failed.
    let dirty = false;
    for (const task of this.state.tasks) {
      if (task.status === "running") {
        task.status = "failed";
        task.error = task.error ?? "interrupted: process restarted while running";
        task.updatedAt = nowIso();
        dirty = true;
      }
    }
    if (dirty) this.persist();
  }

  get concurrency(): number {
    return this.maxConcurrency;
  }

  setMaxConcurrency(n: number): void {
    this.maxConcurrency = Math.max(1, Math.floor(n));
    this.state.maxConcurrency = this.maxConcurrency;
    this.persist();
    void this.pump();
  }

  listTasks(): QueueTaskRecord[] {
    return this.state.tasks.map((t) => ({ ...t }));
  }

  getTask(id: string): QueueTaskRecord | undefined {
    const task = this.state.tasks.find((t) => t.id === id);
    return task ? { ...task } : undefined;
  }

  /**
   * Pre-check file ownership overlap against active (queued/running) tasks.
   * Returns conflict descriptors from {@link predictConflicts}.
   */
  predictConflictsFor(
    ownedPaths: readonly string[],
    excludeTaskId?: string,
  ): Array<{ taskId: string; conflicts: string[] }> {
    const owned = normalizeOwnedPaths(ownedPaths);
    const hits: Array<{ taskId: string; conflicts: string[] }> = [];
    for (const other of this.state.tasks) {
      if (excludeTaskId && other.id === excludeTaskId) continue;
      if (other.status !== "queued" && other.status !== "running") continue;
      const conflicts = predictConflicts(owned, other.ownedPaths);
      if (conflicts.length > 0) {
        hits.push({ taskId: other.id, conflicts });
      }
    }
    return hits;
  }

  enqueue(input: EnqueueTaskInput): QueueTaskRecord {
    this.assertOpen();
    const ownedPaths = normalizeOwnedPaths(input.ownedPaths);
    const id = input.id ?? newId("task");
    if (this.state.tasks.some((t) => t.id === id)) {
      throw new WorktreeOrchestratorError(
        "task_exists",
        `Task '${id}' already exists`,
      );
    }
    if (this.blockOnPredictedConflicts) {
      const conflicts = this.predictConflictsFor(ownedPaths);
      if (conflicts.length > 0) {
        const first = conflicts[0]!;
        this.events.onConflict?.(
          {
            id,
            title: input.title,
            ownedPaths,
            status: "queued",
            attempts: 0,
            maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
            createdAt: nowIso(),
            updatedAt: nowIso(),
          },
          first.conflicts,
          first.taskId,
        );
        throw new WorktreeOrchestratorError(
          "predicted_conflict",
          `Task '${id}' conflicts with '${first.taskId}': ${first.conflicts.join("; ")}`,
        );
      }
    }

    const stamp = nowIso();
    const task: QueueTaskRecord = {
      id,
      title: input.title,
      ownedPaths,
      status: "queued",
      attempts: 0,
      maxAttempts: Math.max(1, Math.floor(input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)),
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.state.tasks.push(task);
    this.persist();
    this.events.onEnqueue?.(task);
    void this.pump();
    return { ...task };
  }

  cancel(taskId: string): QueueTaskRecord {
    this.assertOpen();
    const task = this.requireTask(taskId);
    if (task.status === "completed" || task.status === "cancelled") {
      return { ...task };
    }
    const controller = this.controllers.get(taskId);
    if (controller) controller.abort();
    task.status = "cancelled";
    task.updatedAt = nowIso();
    this.persist();
    this.events.onCancel?.(task);
    void this.cleanupWorktree(taskId);
    void this.pump();
    return { ...task };
  }

  retry(taskId: string): QueueTaskRecord {
    this.assertOpen();
    const task = this.requireTask(taskId);
    if (task.status !== "failed" && task.status !== "cancelled") {
      throw new WorktreeOrchestratorError(
        "retry_invalid_status",
        `Task '${taskId}' cannot be retried from status '${task.status}'`,
      );
    }
    if (this.blockOnPredictedConflicts) {
      const conflicts = this.predictConflictsFor(task.ownedPaths, task.id);
      if (conflicts.length > 0) {
        const first = conflicts[0]!;
        this.events.onConflict?.(task, first.conflicts, first.taskId);
        throw new WorktreeOrchestratorError(
          "predicted_conflict",
          `Retry of '${taskId}' conflicts with '${first.taskId}': ${first.conflicts.join("; ")}`,
        );
      }
    }
    task.status = "queued";
    delete task.error;
    delete task.resultSummary;
    delete task.worktreePath;
    delete task.branch;
    delete task.baseCommit;
    task.updatedAt = nowIso();
    this.persist();
    this.events.onRetry?.(task);
    void this.pump();
    return { ...task };
  }

  /** Wait until no queued/running tasks remain (or closed). */
  async idle(): Promise<void> {
    for (;;) {
      if (this.closed) return;
      const busy = this.state.tasks.some(
        (t) => t.status === "queued" || t.status === "running",
      );
      if (!busy && !this.pumping) return;
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  /** Cancel running work, remove leftover worktrees, persist final state. */
  async close(): Promise<void> {
    this.closed = true;
    for (const [id, controller] of this.controllers) {
      controller.abort();
      void id;
    }
    for (const id of [...this.activeWorktrees.keys()]) {
      await this.cleanupWorktree(id);
    }
    this.persist();
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new WorktreeOrchestratorError("queue_closed", "WorktreeTaskQueue is closed");
    }
  }

  private requireTask(id: string): QueueTaskRecord {
    const task = this.state.tasks.find((t) => t.id === id);
    if (!task) {
      throw new WorktreeOrchestratorError("task_not_found", `Task '${id}' not found`);
    }
    return task;
  }

  private persist(): void {
    saveQueueState(this.statePath, this.state);
  }

  private runningCount(): number {
    return this.state.tasks.filter((t) => t.status === "running").length;
  }

  private async pump(): Promise<void> {
    if (this.pumping || this.closed) return;
    this.pumping = true;
    try {
      while (!this.closed) {
        if (this.runningCount() >= this.maxConcurrency) break;
        const next = this.state.tasks.find((t) => t.status === "queued");
        if (!next) break;

        if (this.blockOnPredictedConflicts) {
          const conflicts = this.predictConflictsFor(next.ownedPaths, next.id).filter(
            (hit) => {
              const other = this.state.tasks.find((t) => t.id === hit.taskId);
              return other?.status === "running";
            },
          );
          if (conflicts.length > 0) {
            // Leave queued; another completion may free the overlap.
            // Try a later non-conflicting task if any.
            const alternate = this.state.tasks.find((t) => {
              if (t.status !== "queued" || t.id === next.id) return false;
              const hits = this.predictConflictsFor(t.ownedPaths, t.id).filter(
                (hit) => {
                  const other = this.state.tasks.find((x) => x.id === hit.taskId);
                  return other?.status === "running";
                },
              );
              return hits.length === 0;
            });
            if (!alternate) break;
            void this.startTask(alternate);
            continue;
          }
        }

        void this.startTask(next);
        // Yield so startTask can flip status before we pick again.
        await Promise.resolve();
      }
    } finally {
      this.pumping = false;
      // If work finished during pump, schedule another pass.
      if (
        !this.closed &&
        this.runningCount() < this.maxConcurrency &&
        this.state.tasks.some((t) => t.status === "queued")
      ) {
        queueMicrotask(() => {
          void this.pump();
        });
      }
    }
  }

  private async startTask(task: QueueTaskRecord): Promise<void> {
    if (task.status !== "queued" || this.closed) return;
    if (this.runningCount() >= this.maxConcurrency) return;

    const controller = new AbortController();
    this.controllers.set(task.id, controller);

    let worktree: ManagedWorktree;
    try {
      mkdirSync(this.worktreeRoot, { recursive: true });
      worktree = createManagedWorktree(this.repoRoot, {
        id: `task_${task.id}`,
        parentDir: this.worktreeRoot,
        branchPrefix: "projectos/wo-q",
        ...(this.baseRef ? { baseRef: this.baseRef } : {}),
      });
    } catch (err) {
      task.status = "failed";
      task.error = err instanceof Error ? err.message : String(err);
      task.updatedAt = nowIso();
      this.controllers.delete(task.id);
      this.persist();
      this.events.onFail?.(task, task.error);
      void this.pump();
      return;
    }

    this.activeWorktrees.set(task.id, worktree);
    task.status = "running";
    task.attempts += 1;
    task.worktreePath = worktree.path;
    task.branch = worktree.branch;
    task.baseCommit = worktree.baseCommit;
    task.updatedAt = nowIso();
    delete task.error;
    this.persist();
    this.events.onStart?.(task);

    try {
      const summary = await this.runTask({
        task: { ...task },
        workspaceDir: worktree.path,
        worktree,
        signal: controller.signal,
      });
      // cancel() aborts the controller; status may also flip concurrently.
      if (controller.signal.aborted) {
        task.status = "cancelled";
        task.updatedAt = nowIso();
        this.persist();
        this.events.onCancel?.(task);
      } else {
        task.status = "completed";
        if (summary !== undefined && summary !== null && String(summary).length > 0) {
          task.resultSummary = String(summary);
        }
        task.updatedAt = nowIso();
        this.persist();
        this.events.onComplete?.(task);
      }
    } catch (err) {
      if (controller.signal.aborted) {
        task.status = "cancelled";
        task.updatedAt = nowIso();
        this.persist();
        this.events.onCancel?.(task);
      } else {
        const message = err instanceof Error ? err.message : String(err);
        if (task.attempts < task.maxAttempts) {
          task.status = "queued";
          task.error = message;
          task.updatedAt = nowIso();
          this.persist();
          this.events.onRetry?.(task);
        } else {
          task.status = "failed";
          task.error = message;
          task.updatedAt = nowIso();
          this.persist();
          this.events.onFail?.(task, message);
        }
      }
    } finally {
      this.controllers.delete(task.id);
      await this.cleanupWorktree(task.id);
      void this.pump();
    }
  }

  private async cleanupWorktree(taskId: string): Promise<void> {
    const wt = this.activeWorktrees.get(taskId);
    if (!wt) return;
    this.activeWorktrees.delete(taskId);
    try {
      removeManagedWorktree(wt);
    } catch {
      // best-effort
    }
    const task = this.state.tasks.find((t) => t.id === taskId);
    if (task && task.status !== "running") {
      delete task.worktreePath;
      delete task.branch;
      this.persist();
    }
  }
}

export function createWorktreeTaskQueue(
  options: WorktreeTaskQueueOptions,
): WorktreeTaskQueue {
  return new WorktreeTaskQueue(options);
}
