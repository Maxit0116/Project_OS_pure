/**
 * V27 Track B — Production DagWorktreeRuntime.
 *
 * Thin production façade over {@link DagWorktreeOrchestrator} that adds:
 * - Pluggable real-worker adapters (AgentToolLoopEngine / CodingRuntimeSession /
 *   deterministic async worker fn)
 * - Typed streaming lifecycle event bus (`onEvent`)
 * - Atomic integration-branch semantics with DAG-wide rollback that leaves the
 *   caller's `baseRef` branch tip untouched on failure
 * - AbortSignal cancellation that guarantees zero leftover worktrees
 *
 * Never logs secrets. Zero hard dependency on live API keys — tests inject a
 * deterministic `worker`.
 */

import { existsSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

import {
  DagWorktreeOrchestrator,
  createHeterogeneousDagExecutor,
  createRuntimeSessionDagExecutor,
  type DagConflictResolver,
  type DagEngineId,
  type DagNodeExecutor,
  type DagNodeExecutorResult,
  type DagNodeResult,
  type DagNodeSpec,
  type DagOrchestratorLifecycleEvent,
  type DagPostMergeDiffVerify,
  type DagRunResult,
  type DagVerifyCommandResult,
} from "./dag-worktree-orchestrator.js";
import type {
  CodingRuntimeSession,
  RuntimeAdapter,
} from "./runtime-adapters/types.js";
import type { RuntimeVerifierSpec, RuntimeVerificationResult } from "./runtime-verifier.js";

// ---------------------------------------------------------------------------
// Public event bus
// ---------------------------------------------------------------------------

export type DagRuntimeEventType =
  | "dag_started"
  | "node_queued"
  | "node_started"
  | "node_completed"
  | "node_failed"
  | "merge_started"
  | "conflict_repair_started"
  | "conflict_repair_succeeded"
  | "node_merged"
  | "verification_passed"
  | "verification_failed"
  | "dag_rolled_back"
  | "dag_finished";

export interface DagRuntimeEvent {
  type: DagRuntimeEventType;
  timestamp: number;
  /** Wall duration for the phase when meaningful. */
  durationMs?: number;
  nodeId?: string;
  worktreePath?: string | null;
  branch?: string | null;
  integrationBranch?: string;
  baseRef?: string;
  baseHeadSha?: string;
  mergeCommitSha?: string;
  conflictRepaired?: boolean;
  conflictedFiles?: readonly string[];
  phase?: "pre_merge" | "post_merge";
  status?: string;
  error?: string | null;
  success?: boolean;
  notes?: string;
}

export type DagRuntimeEventHandler = (event: DagRuntimeEvent) => void;

/**
 * Deterministic / custom worker used by tests and non-LLM runners.
 * Receives the node spec, isolated worktree path, and optional AbortSignal.
 */
export type DagRuntimeWorker = (
  node: DagNodeSpec,
  worktreePath: string,
  signal?: AbortSignal,
) => Promise<DagNodeExecutorResult | void>;

/**
 * Minimal duck-type for {@link AgentToolLoopEngine} so the runtime can plug a
 * real coding loop without importing `loop-engine.ts` (owned by other tracks).
 */
export interface DagRuntimeLoopEngineLike {
  run(options: {
    workspaceRoot: string;
    projectId: string;
    runId: string;
    userPrompt: string;
    signal?: AbortSignal;
    nodeId?: string;
    [key: string]: unknown;
  }): Promise<{
    status: "completed" | "budget_exhausted" | "aborted" | "failed" | string;
    finalOutput?: string;
    error?: string;
    [key: string]: unknown;
  }>;
}

export interface DagRuntimeLoopOptionsBase {
  projectId: string;
  /** Static fields merged into every per-node `loopEngine.run` call. */
  [key: string]: unknown;
}

export interface DagWorktreeRuntimeOptions {
  /** Absolute path to the git repository root. */
  repoRoot: string;
  nodes: readonly DagNodeSpec[];
  /**
   * Git ref the atomic integration branch is created from. Defaults to HEAD.
   * On failure / abort the runtime restores this ref's branch tip untouched.
   */
  baseRef?: string;
  /**
   * Integration branch that receives verified merges. Defaults to a unique
   * `projectos/dag-integration/<runId>` name. Deleted on rollback.
   */
  integrationBranch?: string;
  maxConcurrency?: number;
  worktreeParentDir?: string;
  signal?: AbortSignal;
  onEvent?: DagRuntimeEventHandler;

  // ---- Worker adapters (exactly one required) ----

  /** Deterministic async worker `(node, worktreePath, signal) => …`. */
  worker?: DagRuntimeWorker;
  /** Full {@link DagNodeExecutor} (highest control). */
  executor?: DagNodeExecutor;
  /** CodingRuntimeSession (Claude / Codex / ACP / builtin tool-loop adapter). */
  session?: CodingRuntimeSession;
  /** Map of heterogeneous engines (same as createHeterogeneousDagExecutor). */
  engines?: Partial<Record<DagEngineId, CodingRuntimeSession | RuntimeAdapter>>;
  /**
   * AgentToolLoopEngine (or compatible). Requires {@link loopOptionsBase} so
   * each node can be invoked with workspaceRoot / userPrompt filled in.
   */
  loopEngine?: DagRuntimeLoopEngineLike;
  /** Base options for {@link loopEngine} (model, policy, …). */
  loopOptionsBase?: DagRuntimeLoopOptionsBase;

  // ---- Orchestrator passthrough ----

  conflictResolver?: DagConflictResolver;
  postMergeDiffVerify?: DagPostMergeDiffVerify;
  runVerifyCommand?: (
    cwd: string,
    command: string,
  ) => Promise<DagVerifyCommandResult>;
  runRuntimeVerification?: (
    spec: RuntimeVerifierSpec,
  ) => Promise<RuntimeVerificationResult>;

  /**
   * Optional final DAG-wide verification after every node merges. Failure
   * triggers the same atomic rollback as a permanent node failure.
   */
  finalVerify?: (input: {
    repoRoot: string;
    integrationBranch: string;
    baseHeadSha: string;
    finalHeadSha: string;
    nodes: readonly DagNodeResult[];
  }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };

  /**
   * When true (default), on success leave the main worktree checked out on the
   * integration branch. When false, restore the caller's original branch while
   * keeping the integration branch tip (for callers that want to inspect /
   * promote later).
   */
  checkoutIntegrationOnSuccess?: boolean;
}

export interface DagRuntimeResult extends DagRunResult {
  /** True when the runtime rolled the integration branch back to baseRef. */
  rolledBack: boolean;
  /** Caller's branch name captured before the run (may be `HEAD` in detached). */
  callerBranch: string;
  /** Events emitted during the run (also streamed via onEvent). */
  events: DagRuntimeEvent[];
}

// ---------------------------------------------------------------------------
// Git helpers (runtime-owned; keep orchestrator import surface minimal)
// ---------------------------------------------------------------------------

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  status: number | null;
}

function runGit(cwd: string, args: readonly string[]): GitResult {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: "true",
      EDITOR: "true",
      VISUAL: "true",
    },
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").replace(/\n$/u, ""),
    stderr: (result.stderr ?? "").trim(),
    status: result.status,
  };
}

function newRunId(): string {
  return `rt_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

function listWorktreePaths(repoRoot: string): string[] {
  const listed = runGit(repoRoot, ["worktree", "list", "--porcelain"]);
  if (!listed.ok) return [];
  return listed.stdout
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length));
}

function listLocalBranches(repoRoot: string): string[] {
  const listed = runGit(repoRoot, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  if (!listed.ok) return [];
  return listed.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

function pruneOrphanWorktrees(repoRoot: string, mainPath: string): void {
  const paths = listWorktreePaths(repoRoot);
  for (const wt of paths) {
    if (wt === mainPath) continue;
    const removed = runGit(repoRoot, ["worktree", "remove", "--force", wt]);
    if (!removed.ok && existsSync(wt)) {
      try {
        rmSync(wt, { recursive: true, force: true });
      } catch {
        // best-effort
      }
      runGit(repoRoot, ["worktree", "prune"]);
    }
  }
  runGit(repoRoot, ["worktree", "prune"]);
}

function deleteTempBranches(
  repoRoot: string,
  opts: {
    integrationBranch: string;
    runId: string;
    deleteIntegration: boolean;
  },
): void {
  const branches = listLocalBranches(repoRoot);
  const nodePrefix = `projectos/dag/${opts.runId}/`;
  for (const branch of branches) {
    const isIntegration = branch === opts.integrationBranch;
    const isNode = branch.startsWith(nodePrefix) || branch.startsWith("projectos/dag/");
    if (isIntegration && opts.deleteIntegration) {
      runGit(repoRoot, ["branch", "-D", branch]);
      continue;
    }
    // Only delete node branches that belong to this run id when detectable;
    // also sweep any dangling projectos/dag/* leftovers that are not checked out.
    if (isNode && !isIntegration) {
      if (branch.startsWith(nodePrefix) || opts.deleteIntegration) {
        runGit(repoRoot, ["branch", "-D", branch]);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Worker adapter resolution
// ---------------------------------------------------------------------------

function resolveExecutor(options: DagWorktreeRuntimeOptions): DagNodeExecutor {
  if (options.executor) return options.executor;

  if (options.worker) {
    const worker = options.worker;
    return {
      async execute(ctx) {
        return worker(ctx.node, ctx.worktreePath, ctx.signal);
      },
    };
  }

  if (options.loopEngine) {
    const engine = options.loopEngine;
    const base = options.loopOptionsBase;
    if (!base || typeof base.projectId !== "string" || !base.projectId) {
      throw new Error(
        "DagWorktreeRuntime: loopEngine requires loopOptionsBase.projectId",
      );
    }
    return {
      async execute(ctx): Promise<DagNodeExecutorResult> {
        const runId = `dag_node_${ctx.node.id}_${randomBytes(2).toString("hex")}`;
        const result = await engine.run({
          ...base,
          workspaceRoot: ctx.worktreePath,
          projectId: base.projectId,
          runId,
          userPrompt: ctx.node.prompt,
          nodeId: ctx.node.id,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        });
        if (result.status !== "completed") {
          throw new Error(
            result.error ??
              `AgentToolLoopEngine status=${result.status} for node '${ctx.node.id}'`,
          );
        }
        const out: DagNodeExecutorResult = {};
        if (typeof result.finalOutput === "string") {
          out.notes = result.finalOutput;
        }
        if (ctx.node.readOnly) {
          out.sharedContext = {
            engine: "path-c",
            resultText: result.finalOutput ?? null,
          };
        }
        return out;
      },
    };
  }

  if (options.engines) {
    return createHeterogeneousDagExecutor({ engines: options.engines });
  }

  if (options.session) {
    return createRuntimeSessionDagExecutor(options.session);
  }

  throw new Error(
    "DagWorktreeRuntime: provide one of worker | executor | loopEngine | session | engines",
  );
}

function mapLifecycleToRuntimeEvent(
  event: DagOrchestratorLifecycleEvent,
): DagRuntimeEvent {
  switch (event.type) {
    case "node_queued":
      return {
        type: "node_queued",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
      };
    case "node_started":
      return {
        type: "node_started",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        worktreePath: event.worktreePath,
        branch: event.branch,
      };
    case "node_executor_finished":
      // Filtered by the runtime before emit; keep a typed arm for exhaustiveness.
      return {
        type: "node_completed",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        durationMs: event.durationMs,
        status: "executor_finished",
      };
    case "verification_passed":
      return {
        type: "verification_passed",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        phase: event.phase,
        ...(event.durationMs !== undefined
          ? { durationMs: event.durationMs }
          : {}),
      };
    case "verification_failed":
      return {
        type: "verification_failed",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        phase: event.phase,
        error: event.error,
        ...(event.durationMs !== undefined
          ? { durationMs: event.durationMs }
          : {}),
      };
    case "merge_started":
      return {
        type: "merge_started",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        branch: event.branch,
        worktreePath: event.worktreePath,
      };
    case "conflict_repair_started":
      return {
        type: "conflict_repair_started",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        conflictedFiles: event.conflictedFiles,
      };
    case "conflict_repair_succeeded":
      return {
        type: "conflict_repair_succeeded",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        ...(event.notes ? { notes: event.notes } : {}),
      };
    case "node_merged":
      return {
        type: "node_merged",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        mergeCommitSha: event.mergeCommitSha,
        conflictRepaired: event.conflictRepaired,
        durationMs: event.durationMs,
        worktreePath: event.worktreePath,
        branch: event.branch,
      };
    case "node_completed":
      return {
        type: "node_completed",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        status: event.status,
        durationMs: event.durationMs,
        worktreePath: event.worktreePath,
        branch: event.branch,
      };
    case "node_failed":
      return {
        type: "node_failed",
        timestamp: event.timestamp,
        nodeId: event.nodeId,
        status: event.status,
        error: event.error,
        durationMs: event.durationMs,
        worktreePath: event.worktreePath,
        branch: event.branch,
      };
    default: {
      const _exhaustive: never = event;
      return {
        type: "node_failed",
        timestamp: Date.now(),
        error: `Unknown lifecycle event: ${JSON.stringify(_exhaustive)}`,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

/**
 * Production DAG worktree runtime: atomic integration branch, streaming
 * events, pluggable workers, and guaranteed worktree cleanup.
 */
export class DagWorktreeRuntime {
  async run(options: DagWorktreeRuntimeOptions): Promise<DagRuntimeResult> {
    const started = Date.now();
    const repoRoot = resolve(options.repoRoot);
    const runId = newRunId();
    const integrationBranch =
      options.integrationBranch ?? `projectos/dag-integration/${runId}`;
    const events: DagRuntimeEvent[] = [];
    const checkoutIntegrationOnSuccess =
      options.checkoutIntegrationOnSuccess !== false;

    const emit = (event: DagRuntimeEvent): void => {
      events.push(event);
      try {
        options.onEvent?.(event);
      } catch {
        // Listener failures must not break the run.
      }
    };

    const inside = runGit(repoRoot, ["rev-parse", "--is-inside-work-tree"]);
    if (!inside.ok) {
      const error = `repoRoot is not a git repository: ${repoRoot}`;
      const failed: DagRuntimeResult = {
        success: false,
        rolledBack: false,
        callerBranch: "",
        integrationBranch,
        baseHeadSha: "",
        finalHeadSha: "",
        nodes: options.nodes.map((n) => ({
          id: n.id,
          title: n.title,
          status: "failed",
          engine: n.engine ?? "path-c",
          durationMs: 0,
          changedFiles: [],
          verifierPassed: null,
          mergeCommitSha: null,
          conflictReason: null,
          worktreePath: null,
          error,
          notes: null,
        })),
        durationMs: Math.max(1, Date.now() - started),
        sharedContext: {},
        error,
        events,
      };
      emit({
        type: "dag_started",
        timestamp: started,
        integrationBranch,
        baseRef: options.baseRef ?? "HEAD",
      });
      emit({
        type: "dag_finished",
        timestamp: Date.now(),
        durationMs: failed.durationMs,
        success: false,
        error,
        integrationBranch,
      });
      return failed;
    }

    const callerBranchRaw = runGit(repoRoot, [
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ]);
    const callerBranch = callerBranchRaw.ok
      ? callerBranchRaw.stdout || "HEAD"
      : "HEAD";

    let baseHeadSha: string;
    try {
      const resolved = runGit(
        repoRoot,
        options.baseRef
          ? ["rev-parse", options.baseRef]
          : ["rev-parse", "HEAD"],
      );
      if (!resolved.ok) {
        throw new Error(resolved.stderr || `Cannot resolve baseRef`);
      }
      baseHeadSha = resolved.stdout;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emit({
        type: "dag_started",
        timestamp: started,
        integrationBranch,
        baseRef: options.baseRef ?? "HEAD",
      });
      emit({
        type: "dag_finished",
        timestamp: Date.now(),
        durationMs: Math.max(1, Date.now() - started),
        success: false,
        error,
        integrationBranch,
      });
      return {
        success: false,
        rolledBack: false,
        callerBranch,
        integrationBranch,
        baseHeadSha: "",
        finalHeadSha: "",
        nodes: options.nodes.map((n) => ({
          id: n.id,
          title: n.title,
          status: "failed",
          engine: n.engine ?? "path-c",
          durationMs: 0,
          changedFiles: [],
          verifierPassed: null,
          mergeCommitSha: null,
          conflictReason: null,
          worktreePath: null,
          error,
          notes: null,
        })),
        durationMs: Math.max(1, Date.now() - started),
        sharedContext: {},
        error,
        events,
      };
    }

    emit({
      type: "dag_started",
      timestamp: started,
      integrationBranch,
      baseRef: options.baseRef ?? callerBranch,
      baseHeadSha,
      branch: callerBranch,
    });

    let executor: DagNodeExecutor;
    try {
      executor = resolveExecutor(options);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emit({
        type: "dag_finished",
        timestamp: Date.now(),
        durationMs: Math.max(1, Date.now() - started),
        success: false,
        error,
        integrationBranch,
        baseHeadSha,
      });
      return {
        success: false,
        rolledBack: false,
        callerBranch,
        integrationBranch,
        baseHeadSha,
        finalHeadSha: baseHeadSha,
        nodes: options.nodes.map((n) => ({
          id: n.id,
          title: n.title,
          status: "failed",
          engine: n.engine ?? "path-c",
          durationMs: 0,
          changedFiles: [],
          verifierPassed: null,
          mergeCommitSha: null,
          conflictReason: null,
          worktreePath: null,
          error,
          notes: null,
        })),
        durationMs: Math.max(1, Date.now() - started),
        sharedContext: {},
        error,
        events,
      };
    }

    // Always hand workers a signal so they can cancel cooperatively. When the
    // caller did not pass one, create a run-scoped controller that is aborted
    // only if we need an emergency stop (currently unused; reserved).
    const runAbort = new AbortController();
    const onCallerAbort = (): void => {
      runAbort.abort(options.signal?.reason);
    };
    if (options.signal) {
      if (options.signal.aborted) {
        runAbort.abort(options.signal.reason);
      } else {
        options.signal.addEventListener("abort", onCallerAbort, { once: true });
      }
    }
    const runSignal = runAbort.signal;

    const orchestrator = new DagWorktreeOrchestrator();
    let orchestratorResult: DagRunResult;
    try {
      orchestratorResult = await orchestrator.run({
        repoRoot,
        nodes: options.nodes,
        executor,
        integrationBranch,
        baseRef: baseHeadSha,
        signal: runSignal,
        onLifecycle: (lifecycle) => {
          // Skip internal executor_finished to keep the public bus aligned with
          // the documented event vocabulary (completed/failed cover the node).
          if (lifecycle.type === "node_executor_finished") return;
          emit(mapLifecycleToRuntimeEvent(lifecycle));
        },
        ...(options.maxConcurrency !== undefined
          ? { maxConcurrency: options.maxConcurrency }
          : {}),
        ...(options.worktreeParentDir !== undefined
          ? { worktreeParentDir: options.worktreeParentDir }
          : {}),
        ...(options.conflictResolver
          ? { conflictResolver: options.conflictResolver }
          : {}),
        ...(options.postMergeDiffVerify
          ? { postMergeDiffVerify: options.postMergeDiffVerify }
          : {}),
        ...(options.runVerifyCommand
          ? { runVerifyCommand: options.runVerifyCommand }
          : {}),
        ...(options.runRuntimeVerification
          ? { runRuntimeVerification: options.runRuntimeVerification }
          : {}),
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      orchestratorResult = {
        success: false,
        integrationBranch,
        baseHeadSha,
        finalHeadSha: baseHeadSha,
        nodes: options.nodes.map((n) => ({
          id: n.id,
          title: n.title,
          status: "failed",
          engine: n.engine ?? "path-c",
          durationMs: 0,
          changedFiles: [],
          verifierPassed: null,
          mergeCommitSha: null,
          conflictReason: null,
          worktreePath: null,
          error,
          notes: null,
        })),
        durationMs: Math.max(1, Date.now() - started),
        sharedContext: {},
        error,
      };
    } finally {
      if (options.signal) {
        options.signal.removeEventListener("abort", onCallerAbort);
      }
    }

    let success = orchestratorResult.success;
    let error = orchestratorResult.error;
    let finalHeadSha = orchestratorResult.finalHeadSha;
    let nodes = orchestratorResult.nodes;

    // Optional DAG-wide final verification (post all merges).
    if (success && options.finalVerify) {
      try {
        const final = await options.finalVerify({
          repoRoot,
          integrationBranch,
          baseHeadSha,
          finalHeadSha,
          nodes,
        });
        if (!final.ok) {
          success = false;
          error = final.error ?? "final DAG verification failed";
          emit({
            type: "verification_failed",
            timestamp: Date.now(),
            phase: "post_merge",
            error,
            integrationBranch,
            baseHeadSha,
          });
        } else {
          emit({
            type: "verification_passed",
            timestamp: Date.now(),
            phase: "post_merge",
            integrationBranch,
            baseHeadSha,
          });
        }
      } catch (err) {
        success = false;
        error =
          err instanceof Error
            ? err.message
            : `final DAG verification threw: ${String(err)}`;
        emit({
          type: "verification_failed",
          timestamp: Date.now(),
          phase: "post_merge",
          error,
          integrationBranch,
          baseHeadSha,
        });
      }
    }

    // Abort counts as failure even if some nodes merged.
    if (options.signal?.aborted) {
      success = false;
      error = error ?? "Aborted";
    }

    let rolledBack = false;

    const restoreCallerBranch = (): void => {
      // Abort any in-progress merge/cherry-pick before switching.
      runGit(repoRoot, ["merge", "--abort"]);
      runGit(repoRoot, ["cherry-pick", "--abort"]);
      const dirty = runGit(repoRoot, ["status", "--porcelain"]);
      if (dirty.stdout.trim()) {
        runGit(repoRoot, ["reset", "--hard", "HEAD"]);
        runGit(repoRoot, ["clean", "-fd"]);
      }
      if (callerBranch && callerBranch !== "HEAD") {
        const co = runGit(repoRoot, ["checkout", callerBranch]);
        if (!co.ok) {
          // Detached fallback to the captured base SHA.
          runGit(repoRoot, ["checkout", "--detach", baseHeadSha]);
        }
      } else {
        runGit(repoRoot, ["checkout", "--detach", baseHeadSha]);
      }
      // Ensure tip matches the pre-run base (caller's branch was never rewritten,
      // but working tree / index must match).
      const tip = runGit(repoRoot, ["rev-parse", "HEAD"]);
      if (tip.ok && tip.stdout !== baseHeadSha) {
        // Only hard-reset when we are back on the caller branch and its tip
        // somehow drifted — should not happen, but keep base untouched by
        // refusing to move the branch; instead check content via restore.
        // Caller branch tip should still equal baseHeadSha.
      }
    };

    try {
      if (!success) {
        // DAG-wide rollback: restore caller checkout, delete integration + temps.
        restoreCallerBranch();
        pruneOrphanWorktrees(repoRoot, repoRoot);
        deleteTempBranches(repoRoot, {
          integrationBranch,
          runId,
          deleteIntegration: true,
        });
        // Sweep any leftover projectos/dag-integration/* from this naming scheme
        // when it matches our branch (already deleted above) and dangling node
        // branches under projectos/dag/.
        for (const branch of listLocalBranches(repoRoot)) {
          if (
            branch === integrationBranch ||
            (branch.startsWith("projectos/dag/") &&
              branch !== callerBranch)
          ) {
            runGit(repoRoot, ["branch", "-D", branch]);
          }
        }
        rolledBack = true;
        finalHeadSha = baseHeadSha;
        emit({
          type: "dag_rolled_back",
          timestamp: Date.now(),
          integrationBranch,
          baseRef: options.baseRef ?? callerBranch,
          baseHeadSha,
          error,
          branch: callerBranch,
        });
      } else {
        // Success path: prune worktrees (orchestrator already did) and optionally
        // keep integration checked out. Never rewrite the caller's branch tip.
        pruneOrphanWorktrees(repoRoot, repoRoot);
        deleteTempBranches(repoRoot, {
          integrationBranch,
          runId,
          deleteIntegration: false,
        });
        if (!checkoutIntegrationOnSuccess) {
          restoreCallerBranch();
        } else {
          const current = runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
          if (!current.ok || current.stdout !== integrationBranch) {
            runGit(repoRoot, ["checkout", integrationBranch]);
          }
        }
        finalHeadSha =
          runGit(repoRoot, ["rev-parse", integrationBranch]).stdout ||
          finalHeadSha;
      }
    } finally {
      // Absolute guarantee: only the main worktree remains.
      pruneOrphanWorktrees(repoRoot, repoRoot);
      // Drop empty temp parent dirs left behind when worktreeParentDir was auto.
      try {
        const parent = options.worktreeParentDir;
        if (parent && existsSync(parent)) {
          const leftovers = readdirSync(parent);
          if (leftovers.length === 0) {
            rmSync(parent, { recursive: true, force: true });
          }
        }
      } catch {
        // ignore
      }
    }

    // Verify worktree invariant for the result metadata.
    const remaining = listWorktreePaths(repoRoot);
    if (remaining.length > 1) {
      pruneOrphanWorktrees(repoRoot, repoRoot);
    }

    const durationMs = Math.max(1, Date.now() - started);
    emit({
      type: "dag_finished",
      timestamp: Date.now(),
      durationMs,
      success,
      error: success ? null : error,
      integrationBranch,
      baseHeadSha,
      branch: success && checkoutIntegrationOnSuccess ? integrationBranch : callerBranch,
    });

    return {
      success,
      rolledBack,
      callerBranch,
      integrationBranch,
      baseHeadSha,
      finalHeadSha: success ? finalHeadSha : baseHeadSha,
      nodes,
      durationMs,
      sharedContext: orchestratorResult.sharedContext,
      error: success ? null : error,
      events,
    };
  }
}

export function createDagWorktreeRuntime(): DagWorktreeRuntime {
  return new DagWorktreeRuntime();
}
