/**
 * V5-3: Parallel worktree coordinator for scoped sub-agent delegation.
 *
 * Fans out research (read-only, shared workspace) and coding (isolated git
 * worktree) children with bounded concurrency, collects structured summaries +
 * patches, rejects file-overlap conflicts before apply, and always tears down
 * temporary worktrees — including on child failure or timeout.
 */

import { randomBytes } from "node:crypto";
import { resolve } from "node:path";

import {
  readCapabilityContext,
  writeCapabilityContext,
} from "../../harness/tool-policy.js";
import {
  cleanupWorktree,
  createIsolatedWorktree,
  mergeWorktreeBack,
  pruneWorktrees,
  WorktreeManagerError,
  type WorktreeSandbox,
} from "../sandbox/worktree-manager.js";
import {
  globFilesTool,
  grepSearchTool,
  listDirTool,
  readFileTool,
} from "../tools/index.js";
import type {
  AgentToolDefinition,
  AgentToolLoopEvent,
  AgentToolLoopModel,
  AgentToolLoopOptions,
  AgentToolLoopResult,
  CapabilityContext,
} from "../types.js";
import { budgetsForBatch } from "./budget.js";
import {
  collectChildPatch,
  detectFileOverlapConflicts,
} from "./patch-collector.js";
import type {
  AgentToolLoopDelegationOptions,
  ChildBudgetShare,
  DelegationBatchResult,
  ResolvedDelegationConfig,
  SubagentTaskResult,
  SubagentTaskSpec,
  SubagentUsage,
} from "./types.js";
import {
  DEFAULT_DELEGATION_MAX_DEPTH,
  DEFAULT_DELEGATION_MAX_PARALLEL,
} from "./types.js";

export interface SubagentCoordinatorParentContext {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  nodeId?: string;
  projectOSRoot?: string;
  model: AgentToolLoopModel;
  policy: CapabilityContext;
  permissionRules?: AgentToolLoopOptions["permissionRules"];
  budget?: AgentToolLoopOptions["budget"];
  signal?: AbortSignal;
  systemPrompt?: string;
  sandboxApprovalResolved?: boolean;
  policyAskResolved?: boolean;
  /** Inherit parent's V7-1 tool profile (golden vs full). */
  toolProfile?: AgentToolLoopOptions["toolProfile"];
  /** Turns / tool calls already spent in the parent (for remaining budget). */
  spent?: { turns?: number; toolCalls?: number; wallClockMs?: number };
}

export interface SubagentWorktreeCoordinatorOptions {
  parent: SubagentCoordinatorParentContext;
  config: ResolvedDelegationConfig;
  runChild: (options: AgentToolLoopOptions) => Promise<AgentToolLoopResult>;
  onEvent?: (event: AgentToolLoopEvent) => void;
}

function emptyUsage(): SubagentUsage {
  return { inputTokens: 0, outputTokens: 0, toolCalls: 0 };
}

function addUsage(a: SubagentUsage, b: SubagentUsage): SubagentUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    toolCalls: a.toolCalls + b.toolCalls,
  };
}

function usageFromResult(result: AgentToolLoopResult): SubagentUsage {
  return {
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    toolCalls: result.usage.toolCalls,
  };
}

function childRunId(parentRunId: string, taskId: string): string {
  const safeTask = taskId.replace(/[^a-zA-Z0-9._-]/gu, "_").slice(0, 40);
  const suffix = randomBytes(3).toString("hex");
  return `${parentRunId}__sub_${safeTask}_${suffix}`;
}

function worktreeIdFor(parentRunId: string, taskId: string): string {
  const safeParent = parentRunId.replace(/[^a-zA-Z0-9._-]/gu, "_").slice(0, 24);
  const safeTask = taskId.replace(/[^a-zA-Z0-9._-]/gu, "_").slice(0, 24);
  const suffix = randomBytes(2).toString("hex");
  return `dlg_${safeParent}_${safeTask}_${suffix}`;
}

function researchTools(): AgentToolDefinition[] {
  return [readFileTool, listDirTool, globFilesTool, grepSearchTool];
}

function narrowPolicyForCoding(
  parent: CapabilityContext,
  ownedPaths: readonly string[],
): CapabilityContext {
  const allowedWrite = ownedPaths.filter((path) =>
    parent.allowedWritePaths.some(
      (allowed) =>
        path === allowed ||
        path.startsWith(`${allowed}/`) ||
        allowed.startsWith(`${path}/`) ||
        allowed === path,
    ),
  );
  const writePaths =
    allowedWrite.length > 0 ? allowedWrite : [...ownedPaths];
  const readPaths = [
    ...new Set([...parent.allowedReadPaths, ...writePaths, ...ownedPaths]),
  ];
  return {
    ...writeCapabilityContext({
      mode: parent.mode === "ask" ? "change" : parent.mode,
      allowedWritePaths: writePaths,
      ...(parent.executionPolicy
        ? { executionPolicy: parent.executionPolicy }
        : {}),
    }),
    allowedReadPaths: readPaths,
  };
}

function narrowPolicyForResearch(
  parent: CapabilityContext,
  ownedPaths: readonly string[] | undefined,
): CapabilityContext {
  const readPaths =
    ownedPaths && ownedPaths.length > 0
      ? [...ownedPaths]
      : parent.allowedReadPaths.length > 0
        ? [...parent.allowedReadPaths]
        : ["."];
  return readCapabilityContext({
    mode: "ask",
    allowedReadPaths: readPaths,
  });
}

function mapChildStatus(
  status: AgentToolLoopResult["status"],
): SubagentTaskResult["status"] {
  switch (status) {
    case "completed":
      return "completed";
    case "aborted":
      return "aborted";
    case "budget_exhausted":
      return "budget_exhausted";
    default:
      return "failed";
  }
}

export function resolveDelegationConfig(
  raw: boolean | AgentToolLoopDelegationOptions | undefined,
): ResolvedDelegationConfig {
  if (raw === undefined || raw === false) {
    return {
      enabled: false,
      maxParallel: DEFAULT_DELEGATION_MAX_PARALLEL,
      maxDepth: DEFAULT_DELEGATION_MAX_DEPTH,
      depth: 0,
    };
  }
  if (raw === true) {
    return {
      enabled: true,
      maxParallel: DEFAULT_DELEGATION_MAX_PARALLEL,
      maxDepth: DEFAULT_DELEGATION_MAX_DEPTH,
      depth: 0,
    };
  }
  return {
    enabled: raw.enabled !== false,
    maxParallel:
      typeof raw.maxParallel === "number" && raw.maxParallel >= 1
        ? Math.floor(raw.maxParallel)
        : DEFAULT_DELEGATION_MAX_PARALLEL,
    maxDepth:
      typeof raw.maxDepth === "number" && raw.maxDepth >= 0
        ? Math.floor(raw.maxDepth)
        : DEFAULT_DELEGATION_MAX_DEPTH,
    depth:
      typeof raw.depth === "number" && raw.depth >= 0
        ? Math.floor(raw.depth)
        : 0,
    ...(raw.resolveChildModel
      ? { resolveChildModel: raw.resolveChildModel }
      : {}),
    ...(raw.runChild ? { runChild: raw.runChild } : {}),
  };
}

async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  async function pump(): Promise<void> {
    while (true) {
      if (signal?.aborted) {
        throw new Error("aborted");
      }
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]!, index);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, items.length)) },
    () => pump(),
  );
  await Promise.all(workers);
  return results;
}

interface ChildExecutionRecord {
  task: SubagentTaskSpec;
  result: SubagentTaskResult;
  sandbox?: WorktreeSandbox | undefined;
  /** Coding child finished cleanly enough to consider for merge-back. */
  mergeCandidate: boolean;
}

/**
 * Coordinates parallel sub-agent execution with ownership fences and cleanup.
 */
export class SubagentWorktreeCoordinator {
  private readonly parent: SubagentCoordinatorParentContext;
  private readonly config: ResolvedDelegationConfig;
  private readonly runChild: (
    options: AgentToolLoopOptions,
  ) => Promise<AgentToolLoopResult>;
  private readonly onEvent?: (event: AgentToolLoopEvent) => void;
  private readonly activeControllers = new Set<AbortController>();
  private readonly activeWorktrees = new Set<string>();

  constructor(options: SubagentWorktreeCoordinatorOptions) {
    this.parent = options.parent;
    this.config = options.config;
    this.runChild = options.runChild;
    if (options.onEvent) this.onEvent = options.onEvent;
  }

  get depth(): number {
    return this.config.depth;
  }

  get maxDepth(): number {
    return this.config.maxDepth;
  }

  /** True when this run is allowed to spawn children. */
  canDelegate(): boolean {
    return this.config.enabled && this.config.depth < this.config.maxDepth;
  }

  cancelAll(reason = "parent cancelled"): void {
    for (const controller of this.activeControllers) {
      try {
        controller.abort(reason);
      } catch {
        /* ignore */
      }
    }
    this.activeControllers.clear();
  }

  private emit(event: AgentToolLoopEvent): void {
    this.onEvent?.(event);
  }

  private emitDelegation(input: {
    action: "started" | "completed" | "failed" | "conflict" | "cleanup";
    taskId: string;
    childRunId: string;
    mode: SubagentTaskSpec["mode"];
    detail?: string | undefined;
    changedFiles?: string[] | undefined;
    conflictFiles?: string[] | undefined;
  }): void {
    this.emit({
      kind: "subagent_delegation",
      action: input.action,
      taskId: input.taskId,
      childRunId: input.childRunId,
      mode: input.mode,
      timestamp: new Date().toISOString(),
      ...(input.detail !== undefined && input.detail !== ""
        ? { detail: input.detail }
        : {}),
      ...(input.changedFiles !== undefined
        ? { changedFiles: input.changedFiles }
        : {}),
      ...(input.conflictFiles !== undefined
        ? { conflictFiles: input.conflictFiles }
        : {}),
    });
  }

  private async resolveModel(
    task: SubagentTaskSpec,
  ): Promise<AgentToolLoopModel> {
    if (this.config.resolveChildModel) {
      const resolved = await this.config.resolveChildModel(task);
      if (resolved) return resolved;
    }
    return this.parent.model;
  }

  private buildChildOptions(input: {
    task: SubagentTaskSpec;
    childRunId: string;
    budget: ChildBudgetShare;
    workspaceRoot: string;
    policy: CapabilityContext;
    model: AgentToolLoopModel;
    tools?: AgentToolDefinition[];
    includeBuiltins: boolean;
    signal: AbortSignal;
  }): AgentToolLoopOptions {
    const parent = this.parent;
    const childDepth = this.config.depth + 1;
    // Children never get a live delegate_subtask tool at/above maxDepth.
    const childCanDelegate = childDepth < this.config.maxDepth;

    const options: AgentToolLoopOptions = {
      workspaceRoot: input.workspaceRoot,
      projectId: parent.projectId,
      runId: input.childRunId,
      userPrompt: input.task.prompt,
      model: input.model,
      policy: input.policy,
      budget: {
        maxTurns: input.budget.maxTurns,
        maxToolCalls: input.budget.maxToolCalls,
        maxWallClockMs: input.budget.maxWallClockMs,
        ...(input.budget.maxTokens !== undefined
          ? { maxTokens: input.budget.maxTokens }
          : {}),
      },
      includeBuiltins: input.includeBuiltins,
      // Propagate depth so nested attempts hit the depth guard.
      delegation: {
        enabled: childCanDelegate,
        maxDepth: this.config.maxDepth,
        depth: childDepth,
        maxParallel: this.config.maxParallel,
      },
      signal: input.signal,
      // Keep children lean: no durability / tiering inheritance by default.
      // projectOSRoot stays worktree-local so backups/checkpoints do not leak
      // into the parent .projectos tree.
    };

    if (parent.nodeId) options.nodeId = parent.nodeId;
    if (parent.systemPrompt) {
      options.systemPrompt =
        input.task.mode === "research"
          ? `${parent.systemPrompt}\n\nYou are a read-only research sub-agent. Do not attempt edits.`
          : `${parent.systemPrompt}\n\nYou are an isolated coding sub-agent. Only edit files within your ownership fence.`;
    } else if (input.task.mode === "research") {
      options.systemPrompt =
        "You are a read-only research sub-agent. Explore with read tools and summarize findings. Do not edit files.";
    }
    if (parent.permissionRules) options.permissionRules = parent.permissionRules;
    if (parent.sandboxApprovalResolved !== undefined) {
      options.sandboxApprovalResolved = parent.sandboxApprovalResolved;
    }
    if (parent.policyAskResolved !== undefined) {
      options.policyAskResolved = parent.policyAskResolved;
    }
    if (parent.toolProfile) {
      options.toolProfile = parent.toolProfile;
    }
    if (input.tools) options.tools = input.tools;

    return options;
  }

  private async runResearchChild(
    task: SubagentTaskSpec,
    budget: ChildBudgetShare,
  ): Promise<ChildExecutionRecord> {
    const started = Date.now();
    const runId = childRunId(this.parent.runId, task.id);
    const controller = new AbortController();
    this.activeControllers.add(controller);

    const onParentAbort = () => {
      controller.abort(this.parent.signal?.reason ?? "parent aborted");
    };
    if (this.parent.signal) {
      if (this.parent.signal.aborted) onParentAbort();
      else this.parent.signal.addEventListener("abort", onParentAbort, { once: true });
    }

    this.emitDelegation({
      action: "started",
      taskId: task.id,
      childRunId: runId,
      mode: "research",
    });

    try {
      const model = await this.resolveModel(task);
      const options = this.buildChildOptions({
        task,
        childRunId: runId,
        budget,
        workspaceRoot: this.parent.workspaceRoot,
        policy: narrowPolicyForResearch(this.parent.policy, task.ownedPaths),
        model,
        tools: researchTools(),
        includeBuiltins: false,
        signal: controller.signal,
      });

      const loopResult = await this.runChild(options);
      const status = mapChildStatus(loopResult.status);
      const result: SubagentTaskResult = {
        id: task.id,
        mode: "research",
        status,
        summary: loopResult.finalOutput || loopResult.stopReason,
        childRunId: runId,
        changedFiles: [],
        usage: usageFromResult(loopResult),
        durationMs: Date.now() - started,
        applied: false,
        ...(loopResult.error ? { error: loopResult.error } : {}),
        ...(status !== "completed"
          ? { error: loopResult.error ?? loopResult.stopReason }
          : {}),
      };

      this.emitDelegation({
        action: status === "completed" ? "completed" : "failed",
        taskId: task.id,
        childRunId: runId,
        mode: "research",
        ...(result.error !== undefined ? { detail: result.error } : {}),
      });

      return { task, result, mergeCandidate: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.emitDelegation({
        action: "failed",
        taskId: task.id,
        childRunId: runId,
        mode: "research",
        detail: message,
      });
      return {
        task,
        mergeCandidate: false,
        result: {
          id: task.id,
          mode: "research",
          status: controller.signal.aborted ? "aborted" : "failed",
          summary: "",
          childRunId: runId,
          changedFiles: [],
          usage: emptyUsage(),
          durationMs: Date.now() - started,
          error: message,
          applied: false,
        },
      };
    } finally {
      this.activeControllers.delete(controller);
      if (this.parent.signal) {
        this.parent.signal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  private async runCodingChild(
    task: SubagentTaskSpec,
    budget: ChildBudgetShare,
  ): Promise<ChildExecutionRecord> {
    const started = Date.now();
    const runId = childRunId(this.parent.runId, task.id);
    const ownedPaths = task.ownedPaths ?? [];
    if (ownedPaths.length === 0) {
      return {
        task,
        mergeCandidate: false,
        result: {
          id: task.id,
          mode: "coding",
          status: "failed",
          summary: "",
          childRunId: runId,
          changedFiles: [],
          usage: emptyUsage(),
          durationMs: Date.now() - started,
          error: "coding sub-agents require ownedPaths",
          applied: false,
        },
      };
    }

    const root = resolve(this.parent.workspaceRoot);
    let sandbox: WorktreeSandbox | undefined;
    const controller = new AbortController();
    this.activeControllers.add(controller);

    const onParentAbort = () => {
      controller.abort(this.parent.signal?.reason ?? "parent aborted");
    };
    if (this.parent.signal) {
      if (this.parent.signal.aborted) onParentAbort();
      else this.parent.signal.addEventListener("abort", onParentAbort, { once: true });
    }

    try {
      try {
        pruneWorktrees(root);
      } catch {
        /* best-effort */
      }

      sandbox = createIsolatedWorktree(root, {
        id: worktreeIdFor(this.parent.runId, task.id),
        ownedPaths,
      });
      this.activeWorktrees.add(sandbox.id);

      this.emitDelegation({
        action: "started",
        taskId: task.id,
        childRunId: runId,
        mode: "coding",
        detail: `worktree=${sandbox.id}`,
      });

      const model = await this.resolveModel(task);
      const options = this.buildChildOptions({
        task,
        childRunId: runId,
        budget,
        workspaceRoot: sandbox.path,
        policy: narrowPolicyForCoding(this.parent.policy, ownedPaths),
        model,
        includeBuiltins: true,
        signal: controller.signal,
      });

      const loopResult = await this.runChild(options);
      const collected = collectChildPatch(root, sandbox);

      if (collected.unownedChanges.length > 0) {
        const result: SubagentTaskResult = {
          id: task.id,
          mode: "coding",
          status: "ownership_conflict",
          summary: loopResult.finalOutput || "",
          childRunId: runId,
          changedFiles: collected.changedFiles,
          patch: collected.patch,
          worktreeId: sandbox.id,
          usage: usageFromResult(loopResult),
          durationMs: Date.now() - started,
          error: `unowned changes outside fence: ${collected.unownedChanges.join(", ")}`,
          applied: false,
          ...(loopResult.fileDiffs.length > 0
            ? { fileDiffs: loopResult.fileDiffs }
            : {}),
        };
        this.emitDelegation({
          action: "conflict",
          taskId: task.id,
          childRunId: runId,
          mode: "coding",
          ...(result.error !== undefined ? { detail: result.error } : {}),
          changedFiles: collected.changedFiles,
        });
        return { task, result, sandbox, mergeCandidate: false };
      }

      const status = mapChildStatus(loopResult.status);
      const mergeCandidate = status === "completed";
      const result: SubagentTaskResult = {
        id: task.id,
        mode: "coding",
        status,
        summary: loopResult.finalOutput || loopResult.stopReason,
        childRunId: runId,
        changedFiles: collected.changedFiles,
        patch: collected.patch,
        worktreeId: sandbox.id,
        usage: usageFromResult(loopResult),
        durationMs: Date.now() - started,
        applied: false,
        ...(loopResult.error || status !== "completed"
          ? { error: loopResult.error ?? loopResult.stopReason }
          : {}),
        ...(loopResult.fileDiffs.length > 0
          ? { fileDiffs: loopResult.fileDiffs }
          : {}),
      };

      this.emitDelegation({
        action: status === "completed" ? "completed" : "failed",
        taskId: task.id,
        childRunId: runId,
        mode: "coding",
        ...(result.error !== undefined ? { detail: result.error } : {}),
        changedFiles: collected.changedFiles,
      });

      return { task, result, sandbox, mergeCandidate };
    } catch (error) {
      const message =
        error instanceof WorktreeManagerError
          ? `${error.code}: ${error.message}`
          : error instanceof Error
            ? error.message
            : String(error);
      const status: SubagentTaskResult["status"] =
        error instanceof WorktreeManagerError &&
        error.code === "ownership_conflict"
          ? "ownership_conflict"
          : controller.signal.aborted
            ? "aborted"
            : "failed";

      this.emitDelegation({
        action: status === "ownership_conflict" ? "conflict" : "failed",
        taskId: task.id,
        childRunId: runId,
        mode: "coding",
        detail: message,
      });

      const failResult: SubagentTaskResult = {
        id: task.id,
        mode: "coding",
        status,
        summary: "",
        childRunId: runId,
        changedFiles: [],
        usage: emptyUsage(),
        durationMs: Date.now() - started,
        error: message,
        applied: false,
        ...(sandbox ? { worktreeId: sandbox.id } : {}),
      };
      return {
        task,
        ...(sandbox ? { sandbox } : {}),
        mergeCandidate: false,
        result: failResult,
      };
    } finally {
      this.activeControllers.delete(controller);
      if (this.parent.signal) {
        this.parent.signal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  private cleanupSandbox(sandbox: WorktreeSandbox | undefined): void {
    if (!sandbox) return;
    const root = resolve(this.parent.workspaceRoot);
    try {
      cleanupWorktree(root, sandbox.id, { deleteBranch: true });
      this.emitDelegation({
        action: "cleanup",
        taskId: sandbox.id,
        childRunId: sandbox.id,
        mode: "coding",
        detail: `removed worktree ${sandbox.id}`,
      });
    } catch (error) {
      this.emitDelegation({
        action: "cleanup",
        taskId: sandbox.id,
        childRunId: sandbox.id,
        mode: "coding",
        detail:
          error instanceof Error
            ? `cleanup failed: ${error.message}`
            : "cleanup failed",
      });
    } finally {
      this.activeWorktrees.delete(sandbox.id);
    }
  }

  /**
   * Run a batch of subtasks with bounded concurrency, conflict detection, and
   * guaranteed worktree teardown.
   */
  async delegate(tasks: readonly SubagentTaskSpec[]): Promise<DelegationBatchResult> {
    if (!this.canDelegate()) {
      const results: SubagentTaskResult[] = tasks.map((task) => ({
        id: task.id,
        mode: task.mode,
        status: "depth_exceeded" as const,
        summary: "",
        childRunId: childRunId(this.parent.runId, task.id),
        changedFiles: [],
        usage: emptyUsage(),
        durationMs: 0,
        error: `delegation depth ${this.config.depth} >= maxDepth ${this.config.maxDepth}`,
        applied: false,
      }));
      return {
        results,
        conflictFiles: [],
        ok: false,
        usage: emptyUsage(),
      };
    }

    if (tasks.length === 0) {
      return { results: [], conflictFiles: [], ok: true, usage: emptyUsage() };
    }

    const seenIds = new Set<string>();
    for (const task of tasks) {
      if (!task.id || !task.prompt || !task.mode) {
        throw new Error("each subtask requires id, prompt, and mode");
      }
      if (task.mode !== "research" && task.mode !== "coding") {
        throw new Error(`invalid subtask mode: ${String(task.mode)}`);
      }
      if (seenIds.has(task.id)) {
        throw new Error(`duplicate subtask id: ${task.id}`);
      }
      seenIds.add(task.id);
    }

    // Reject overlapping ownership fences before spawning any coding child.
    const codingOwned: Array<{ id: string; ownedPaths: string[] }> = [];
    for (const task of tasks) {
      if (task.mode !== "coding") continue;
      const owned = task.ownedPaths ?? [];
      for (const other of codingOwned) {
        for (const left of owned) {
          for (const right of other.ownedPaths) {
            if (
              left === right ||
              left.startsWith(`${right}/`) ||
              right.startsWith(`${left}/`)
            ) {
              return {
                results: tasks.map((t): SubagentTaskResult => {
                  const involved = t.id === task.id || t.id === other.id;
                  return {
                    id: t.id,
                    mode: t.mode,
                    status: involved ? "ownership_conflict" : "failed",
                    summary: "",
                    childRunId: childRunId(this.parent.runId, t.id),
                    changedFiles: [],
                    usage: emptyUsage(),
                    durationMs: 0,
                    error: involved
                      ? `ownedPaths overlap between '${task.id}' and '${other.id}'`
                      : "batch aborted due to ownership overlap",
                    applied: false,
                    ...(involved ? { conflictFiles: [left, right] } : {}),
                  };
                }),
                conflictFiles: [left, right].sort(),
                ok: false,
                usage: emptyUsage(),
              };
            }
          }
        }
      }
      codingOwned.push({ id: task.id, ownedPaths: [...owned] });
    }

    const budgetMap = budgetsForBatch(
      this.parent.budget,
      tasks,
      this.parent.spent,
    );

    const executed = await mapPool(
      tasks,
      this.config.maxParallel,
      async (task) => {
        const budget = budgetMap.get(task.id)!;
        if (task.mode === "research") {
          return this.runResearchChild(task, budget);
        }
        return this.runCodingChild(task, budget);
      },
      this.parent.signal,
    );

    // Cross-child file-overlap on collected patches (defense in depth beyond
    // ownedPaths fences — e.g. if two fences somehow yield the same file).
    const mergeCandidates = executed.filter((row) => row.mergeCandidate);
    const overlap = detectFileOverlapConflicts(
      mergeCandidates.map((row) => ({
        id: row.task.id,
        changedFiles: row.result.changedFiles,
      })),
    );
    const conflictedIds = new Set(overlap.conflictingTaskIds);

    const root = resolve(this.parent.workspaceRoot);
    const finalResults: SubagentTaskResult[] = [];
    let aggregate = emptyUsage();

    try {
      for (const row of executed) {
        aggregate = addUsage(aggregate, row.result.usage);

        if (row.mergeCandidate && conflictedIds.has(row.task.id)) {
          const conflicted: SubagentTaskResult = {
            ...row.result,
            status: "conflict",
            conflictFiles: overlap.conflictFiles.filter((file) =>
              row.result.changedFiles.includes(file),
            ),
            error: `file overlap conflict with sibling sub-agents: ${overlap.conflictFiles.join(", ")}`,
            applied: false,
          };
          this.emitDelegation({
            action: "conflict",
            taskId: row.task.id,
            childRunId: row.result.childRunId,
            mode: "coding",
            ...(conflicted.error !== undefined
              ? { detail: conflicted.error }
              : {}),
            ...(conflicted.conflictFiles !== undefined
              ? { conflictFiles: conflicted.conflictFiles }
              : {}),
            changedFiles: row.result.changedFiles,
          });
          finalResults.push(conflicted);
          continue;
        }

        if (row.mergeCandidate && row.sandbox) {
          try {
            const merged = mergeWorktreeBack(root, row.sandbox.id, {
              commitMessage: `delegate_subtask ${row.task.id}`,
            });
            if (!merged.ok) {
              finalResults.push({
                ...row.result,
                status: "conflict",
                conflictFiles: merged.conflictFiles,
                error: `merge conflict with parent workspace: ${merged.conflictFiles.join(", ")}`,
                applied: false,
              });
              this.emitDelegation({
                action: "conflict",
                taskId: row.task.id,
                childRunId: row.result.childRunId,
                mode: "coding",
                conflictFiles: merged.conflictFiles,
              });
            } else {
              finalResults.push({
                ...row.result,
                changedFiles:
                  merged.mergedFiles.length > 0
                    ? merged.mergedFiles
                    : row.result.changedFiles,
                applied: true,
              });
            }
          } catch (error) {
            finalResults.push({
              ...row.result,
              status: "failed",
              error:
                error instanceof Error
                  ? `merge failed: ${error.message}`
                  : "merge failed",
              applied: false,
            });
          }
          continue;
        }

        finalResults.push(row.result);
      }
    } finally {
      // Always tear down temporary worktrees, even on conflict / failure.
      for (const row of executed) {
        this.cleanupSandbox(row.sandbox);
      }
      for (const leftover of [...this.activeWorktrees]) {
        try {
          cleanupWorktree(root, leftover, { deleteBranch: true });
        } catch {
          /* best-effort */
        }
        this.activeWorktrees.delete(leftover);
      }
    }

    // Preserve input order.
    const byId = new Map(finalResults.map((item) => [item.id, item]));
    const ordered = tasks.map(
      (task) =>
        byId.get(task.id) ?? {
          id: task.id,
          mode: task.mode,
          status: "failed" as const,
          summary: "",
          childRunId: childRunId(this.parent.runId, task.id),
          changedFiles: [],
          usage: emptyUsage(),
          durationMs: 0,
          error: "missing child result",
          applied: false,
        },
    );

    const allOk = ordered.every((item) => {
      if (item.status !== "completed") return false;
      if (item.mode === "coding" && item.changedFiles.length > 0) {
        return item.applied === true;
      }
      return true;
    });

    return {
      results: ordered,
      conflictFiles: overlap.conflictFiles,
      ok: allOk,
      usage: aggregate,
    };
  }
}
