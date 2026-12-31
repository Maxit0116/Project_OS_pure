/**
 * Path C V15-2 — Graph DAG Multi-Worktree Heterogeneous Engine Parallel
 * Orchestrator + Unified Verifier Gate Merge.
 *
 * Executes a DAG of coding tasks in parallel across isolated git worktrees,
 * routes each node to a heterogeneous engine via an injectable
 * {@link DagNodeExecutor}, and merges ONLY worktrees that pass an independent
 * clean-context verifier gate. Temporary worktrees are always removed in
 * `finally` blocks.
 *
 * Zero dependency on live API keys — tests inject deterministic executors.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

import {
  runRuntimeVerification,
  type RuntimeVerifierSpec,
  type RuntimeVerificationResult,
} from "./runtime-verifier.js";
import type {
  CodingRuntimeRunInput,
  CodingRuntimeSession,
  RuntimeAdapter,
  RuntimeRunInput,
} from "./runtime-adapters/types.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Heterogeneous engines addressable from a DAG node. */
export type DagEngineId =
  | "path-c"
  | "claude-code"
  | "codex"
  | "acp"
  | "grok-build";

/**
 * Runtime verifier attached to a DAG node. `cwd` is optional — the
 * orchestrator always forces it to the node's worktree path at gate time.
 */
export type DagRuntimeVerifierSpec = Omit<RuntimeVerifierSpec, "cwd"> & {
  cwd?: string;
};

export interface DagNodeSpec {
  id: string;
  title: string;
  prompt: string;
  dependsOn: string[];
  engine?: DagEngineId;
  /** When set, reject any edited path that does not start with one of these prefixes. */
  ownedPaths?: string[];
  /** Shell command run inside the clean worktree (exit 0 = pass). */
  verifyCommand?: string;
  /** Optional live localhost HTTP verifier (V14 runtime full-stack). */
  runtimeSpec?: DagRuntimeVerifierSpec;
  /**
   * Node ids whose structured discovery context should be injected into this
   * node's executor. When omitted, all completed dependency contexts are used.
   */
  sharedContextFrom?: string[];
  /**
   * Discovery / read-only node: must not produce a mergeable code diff.
   * Instead it may publish structured `sharedContext` for downstream nodes.
   */
  readOnly?: boolean;
}

export interface DagNodeExecutorContext {
  node: DagNodeSpec;
  worktreePath: string;
  integrationHeadSha: string;
  /** Structured context gathered from discovery / upstream nodes. */
  sharedContext: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface DagNodeExecutorResult {
  /** Structured payload shared with downstream nodes (discovery nodes). */
  sharedContext?: unknown;
  notes?: string;
}

export interface DagNodeExecutor {
  execute(
    ctx: DagNodeExecutorContext,
  ): Promise<DagNodeExecutorResult | void>;
}

export type DagNodeStatus =
  | "pending"
  | "running"
  | "merged"
  | "completed"
  | "skipped"
  | "failed"
  | "conflict"
  | "verifier_rejected"
  | "ownership_violation"
  | "empty_diff";

export interface DagNodeResult {
  id: string;
  title: string;
  status: DagNodeStatus;
  engine: DagEngineId;
  durationMs: number;
  changedFiles: string[];
  verifierPassed: boolean | null;
  mergeCommitSha: string | null;
  conflictReason: string | null;
  worktreePath: string | null;
  error: string | null;
  notes: string | null;
  /** V22: true when merge-conflict self-repair resolved this node. */
  conflictRepaired?: boolean;
  /** V22: post-merge DiffVerifier outcome (null when not run). */
  postMergeVerifierPassed?: boolean | null;
}

export interface DagRunResult {
  success: boolean;
  integrationBranch: string;
  baseHeadSha: string;
  finalHeadSha: string;
  nodes: DagNodeResult[];
  durationMs: number;
  sharedContext: Record<string, unknown>;
  error: string | null;
}

export interface ValidateTaskDagOk {
  ok: true;
  /** Node ids in a stable topological order. */
  order: string[];
}

export interface ValidateTaskDagErr {
  ok: false;
  error: string;
  cycle?: string[];
}

export type ValidateTaskDagResult = ValidateTaskDagOk | ValidateTaskDagErr;

export interface DagVerifyCommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  status: number | null;
}

/**
 * V22 — Injectable merge-conflict self-repair callback.
 *
 * Receives conflicted paths (with git conflict markers still present), both
 * node goals, and the integration repo root. Must rewrite conflicted files to
 * a resolved state (markers removed). Return `{ ok: true, notes? }` on
 * success or `{ ok: false, reason }` to abort the merge cleanly.
 */
export interface DagConflictResolverInput {
  repoRoot: string;
  conflictedFiles: readonly string[];
  /** Node currently being merged (incoming). */
  incomingNode: DagNodeSpec;
  /** Last successfully merged sibling that likely owns the overlapping edits. */
  baseNode: DagNodeSpec | null;
  /** Incoming node goal / prompt. */
  incomingGoal: string;
  /** Base / already-merged node goal when known. */
  baseGoal: string | null;
  /** Raw `git diff --name-only --diff-filter=U` output paths. */
  signal?: AbortSignal;
}

export interface DagConflictResolverResult {
  ok: boolean;
  notes?: string;
  reason?: string;
  /** Optional paths the resolver touched (defaults to conflictedFiles). */
  resolvedFiles?: string[];
}

export type DagConflictResolver = (
  input: DagConflictResolverInput,
) => Promise<DagConflictResolverResult> | DagConflictResolverResult;

/**
 * V22 — Optional post-merge DiffVerifier gate. Defaults to re-running the
 * node's `verifyCommand` inside the integration worktree when set.
 */
export interface DagPostMergeDiffVerifyInput {
  repoRoot: string;
  node: DagNodeSpec;
  mergeCommitSha: string;
  changedFiles: readonly string[];
  conflictRepaired: boolean;
}

export interface DagPostMergeDiffVerifyResult {
  ok: boolean;
  error?: string;
}

export type DagPostMergeDiffVerify = (
  input: DagPostMergeDiffVerifyInput,
) => Promise<DagPostMergeDiffVerifyResult> | DagPostMergeDiffVerifyResult;

export interface DagWorktreeOrchestratorOptions {
  /** Absolute path to the git repository root (integration workspace). */
  repoRoot: string;
  nodes: readonly DagNodeSpec[];
  executor: DagNodeExecutor;
  /** Max nodes executing concurrently in a ready wave. Default 3. */
  maxConcurrency?: number;
  /**
   * Integration branch that receives verified merges. Created from HEAD when
   * missing. Defaults to `projectos/dag-integration/<runId>`.
   */
  integrationBranch?: string;
  /** Parent directory for temporary worktrees. Defaults to a system temp dir. */
  worktreeParentDir?: string;
  signal?: AbortSignal;
  /** Injectable verify-command runner (tests). */
  runVerifyCommand?: (
    cwd: string,
    command: string,
  ) => Promise<DagVerifyCommandResult>;
  /** Injectable runtime verifier (tests). */
  runRuntimeVerification?: (
    spec: RuntimeVerifierSpec,
  ) => Promise<RuntimeVerificationResult>;
  /**
   * V22: Automatic merge-conflict self-repair. When a node merge hits
   * conflicts, invoke this callback with conflict markers + both node goals,
   * then stage resolved files and complete the merge. Abort cleanly if
   * unresolvable / unset.
   */
  conflictResolver?: DagConflictResolver;
  /**
   * V22: Post-merge DiffVerifier. When omitted and the node has
   * `verifyCommand`, that command is re-run in the integration repo after a
   * successful (possibly repaired) merge.
   */
  postMergeDiffVerify?: DagPostMergeDiffVerify;
}

// ---------------------------------------------------------------------------
// Git helpers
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
      // Never block on an interactive editor / credential prompt in CI.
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

function requireGit(cwd: string, args: readonly string[]): string {
  const result = runGit(cwd, args);
  if (!result.ok) {
    throw new Error(
      `git ${args.join(" ")} failed: ${result.stderr || result.stdout || "unknown"}`,
    );
  }
  return result.stdout;
}

function newRunId(): string {
  return `dag_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

function sanitizeBranchSegment(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]+/gu, "-").slice(0, 80);
}

function defaultVerifyCommand(
  cwd: string,
  command: string,
): DagVerifyCommandResult {
  const result = spawnSync(command, {
    cwd,
    encoding: "utf8",
    shell: true,
    maxBuffer: 10 * 1024 * 1024,
    env: process.env,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").replace(/\n$/u, ""),
    stderr: (result.stderr ?? "").trim(),
    status: result.status,
  };
}

// ---------------------------------------------------------------------------
// DAG validation
// ---------------------------------------------------------------------------

/**
 * Validate node ids, dependency references, and absence of cycles.
 * Returns a stable topological order on success.
 */
export function validateTaskDag(
  nodes: readonly DagNodeSpec[],
): ValidateTaskDagResult {
  if (nodes.length === 0) {
    return { ok: true, order: [] };
  }

  const byId = new Map<string, DagNodeSpec>();
  for (const node of nodes) {
    if (!node.id || typeof node.id !== "string") {
      return { ok: false, error: "Every DagNodeSpec requires a non-empty id" };
    }
    if (byId.has(node.id)) {
      return { ok: false, error: `Duplicate node id '${node.id}'` };
    }
    byId.set(node.id, node);
  }

  for (const node of nodes) {
    for (const dep of node.dependsOn) {
      if (!byId.has(dep)) {
        return {
          ok: false,
          error: `Node '${node.id}' depends on unknown node '${dep}'`,
        };
      }
      if (dep === node.id) {
        return {
          ok: false,
          error: `Node '${node.id}' depends on itself`,
          cycle: [node.id, node.id],
        };
      }
    }
  }

  // Kahn topological sort + cycle detection.
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const node of nodes) {
    indegree.set(node.id, 0);
    dependents.set(node.id, []);
  }
  for (const node of nodes) {
    for (const dep of node.dependsOn) {
      indegree.set(node.id, (indegree.get(node.id) ?? 0) + 1);
      dependents.get(dep)!.push(node.id);
    }
  }

  const queue = [...nodes]
    .filter((n) => (indegree.get(n.id) ?? 0) === 0)
    .map((n) => n.id)
    .sort();
  const order: string[] = [];

  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    const next = (dependents.get(id) ?? []).slice().sort();
    for (const child of next) {
      const deg = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, deg);
      if (deg === 0) queue.push(child);
      queue.sort();
    }
  }

  if (order.length !== nodes.length) {
    const remaining = [...indegree.entries()]
      .filter(([, d]) => d > 0)
      .map(([id]) => id)
      .sort();
    const cycle = findCycle(nodes, new Set(remaining));
    return {
      ok: false,
      error: `Task DAG contains a cycle involving: ${remaining.join(", ")}`,
      ...(cycle ? { cycle } : {}),
    };
  }

  return { ok: true, order };
}

function findCycle(
  nodes: readonly DagNodeSpec[],
  remaining: Set<string>,
): string[] | undefined {
  const adj = new Map<string, string[]>();
  for (const node of nodes) {
    if (!remaining.has(node.id)) continue;
    adj.set(
      node.id,
      node.dependsOn.filter((d) => remaining.has(d)),
    );
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  const dfs = (id: string): string[] | undefined => {
    visiting.add(id);
    stack.push(id);
    for (const dep of adj.get(id) ?? []) {
      if (visited.has(dep)) continue;
      if (visiting.has(dep)) {
        const idx = stack.indexOf(dep);
        return [...stack.slice(idx), dep];
      }
      const found = dfs(dep);
      if (found) return found;
    }
    visiting.delete(id);
    stack.pop();
    visited.add(id);
    return undefined;
  };

  for (const id of [...remaining].sort()) {
    if (visited.has(id)) continue;
    const cycle = dfs(id);
    if (cycle) return cycle;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Diff / ownership helpers
// ---------------------------------------------------------------------------

function listChangedFiles(worktreePath: string, baseSha: string): string[] {
  const diff = runGit(worktreePath, [
    "diff",
    "--name-only",
    "--diff-filter=ACDMRTUXB",
    baseSha,
  ]);
  const untracked = runGit(worktreePath, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);
  const files = new Set<string>();
  for (const raw of `${diff.stdout}\n${untracked.stdout}`.split("\n")) {
    const line = raw.trim().replace(/\\/gu, "/");
    if (!line) continue;
    files.add(line);
  }
  return [...files].sort();
}

function listCommitChangedFiles(
  repoRoot: string,
  baseSha: string,
  headSha: string,
): string[] {
  const diff = runGit(repoRoot, [
    "diff",
    "--name-only",
    "--diff-filter=ACDMRTUXB",
    baseSha,
    headSha,
  ]);
  if (!diff.ok) return [];
  return diff.stdout
    .split("\n")
    .map((l) => l.trim().replace(/\\/gu, "/"))
    .filter(Boolean)
    .sort();
}

/**
 * Return paths that fall outside every allowed ownership prefix.
 * Prefixes may be files or directories (`src/` or `src`).
 */
export function findOwnershipViolations(
  changedFiles: readonly string[],
  ownedPaths: readonly string[],
): string[] {
  if (ownedPaths.length === 0) return [];
  const normalizedOwned = ownedPaths.map((p) =>
    p.replace(/\\/gu, "/").replace(/^\.\//u, ""),
  );
  const violations: string[] = [];
  for (const file of changedFiles) {
    const rel = file.replace(/\\/gu, "/").replace(/^\.\//u, "");
    const allowed = normalizedOwned.some((prefix) => {
      if (prefix.endsWith("/")) {
        return rel === prefix.slice(0, -1) || rel.startsWith(prefix);
      }
      return rel === prefix || rel.startsWith(`${prefix}/`);
    });
    if (!allowed) violations.push(rel);
  }
  return violations;
}

function buildSharedContextForNode(
  node: DagNodeSpec,
  contextStore: Map<string, unknown>,
): Record<string, unknown> {
  const sources =
    node.sharedContextFrom && node.sharedContextFrom.length > 0
      ? node.sharedContextFrom
      : node.dependsOn;
  const out: Record<string, unknown> = {};
  for (const id of sources) {
    if (contextStore.has(id)) {
      out[id] = contextStore.get(id);
    }
  }
  return out;
}

function emptyNodeResult(
  node: DagNodeSpec,
  partial: Partial<DagNodeResult> & { status: DagNodeStatus },
): DagNodeResult {
  return {
    id: node.id,
    title: node.title,
    status: partial.status,
    engine: partial.engine ?? node.engine ?? "path-c",
    durationMs: partial.durationMs ?? 0,
    changedFiles: partial.changedFiles ?? [],
    verifierPassed: partial.verifierPassed ?? null,
    mergeCommitSha: partial.mergeCommitSha ?? null,
    conflictReason: partial.conflictReason ?? null,
    worktreePath: partial.worktreePath ?? null,
    error: partial.error ?? null,
    notes: partial.notes ?? null,
    ...(partial.conflictRepaired !== undefined
      ? { conflictRepaired: partial.conflictRepaired }
      : {}),
    ...(partial.postMergeVerifierPassed !== undefined
      ? { postMergeVerifierPassed: partial.postMergeVerifierPassed }
      : {}),
  };
}

/** List paths with unresolved git merge conflicts (`U` status). */
export function listConflictedFiles(repoRoot: string): string[] {
  const diff = runGit(repoRoot, [
    "diff",
    "--name-only",
    "--diff-filter=U",
  ]);
  if (!diff.ok && !diff.stdout.trim()) return [];
  return diff.stdout
    .split("\n")
    .map((l) => l.trim().replace(/\\/gu, "/"))
    .filter(Boolean)
    .sort();
}

function abortMergeState(repoRoot: string): void {
  runGit(repoRoot, ["merge", "--abort"]);
  runGit(repoRoot, ["cherry-pick", "--abort"]);
}

// ---------------------------------------------------------------------------
// Built-in executor adapters
// ---------------------------------------------------------------------------

function isCodingRuntimeSession(
  engine: CodingRuntimeSession | RuntimeAdapter,
): engine is CodingRuntimeSession {
  return "engineId" in engine && typeof (engine as CodingRuntimeSession).run === "function";
}

/**
 * Bridge a map of heterogeneous engines (Path C / Claude / Codex / ACP /
 * Grok Build) into a single {@link DagNodeExecutor}. Nodes without a matching
 * engine fall back to `path-c` when registered, else the first registered
 * engine.
 */
export function createHeterogeneousDagExecutor(options: {
  engines: Partial<
    Record<DagEngineId, CodingRuntimeSession | RuntimeAdapter>
  >;
  /** Optional event / approval hooks forwarded to every engine run. */
  onEvent?: CodingRuntimeRunInput["onEvent"];
  onApprovalRequest?: CodingRuntimeRunInput["onApprovalRequest"];
}): DagNodeExecutor {
  const engines = options.engines;
  return {
    async execute(ctx) {
      const preferred = ctx.node.engine ?? "path-c";
      const engine =
        engines[preferred] ??
        engines["path-c"] ??
        Object.values(engines).find(Boolean);
      if (!engine) {
        throw new Error(
          `No Dag engine registered for '${preferred}' (node '${ctx.node.id}')`,
        );
      }

      let prompt = ctx.node.prompt;
      const contextKeys = Object.keys(ctx.sharedContext);
      if (contextKeys.length > 0) {
        prompt = `${prompt}\n\n## Shared discovery context\n\`\`\`json\n${JSON.stringify(ctx.sharedContext, null, 2)}\n\`\`\``;
      }

      if (isCodingRuntimeSession(engine)) {
        const input: CodingRuntimeRunInput = {
          prompt,
          worktree: {
            cwd: ctx.worktreePath,
            worktreePath: ctx.worktreePath,
            isolated: true,
            baseRef: ctx.integrationHeadSha,
          },
          ...(ctx.signal ? { signal: ctx.signal } : {}),
          ...(options.onEvent ? { onEvent: options.onEvent } : {}),
          ...(options.onApprovalRequest
            ? { onApprovalRequest: options.onApprovalRequest }
            : {}),
        };
        const result = await engine.run(input);
        if (!result.ok) {
          throw new Error(
            result.errorMessage ??
              `Engine '${preferred}' failed for node '${ctx.node.id}'`,
          );
        }
        return buildExecutorBridgeResult(preferred, ctx.node.readOnly === true, result.resultText);
      }

      const input: RuntimeRunInput = {
        cwd: ctx.worktreePath,
        prompt,
        worktree: {
          cwd: ctx.worktreePath,
          worktreePath: ctx.worktreePath,
          isolated: true,
          baseRef: ctx.integrationHeadSha,
        },
        ...(ctx.signal ? { signal: ctx.signal } : {}),
        ...(options.onEvent ? { onEvent: options.onEvent } : {}),
        ...(options.onApprovalRequest
          ? { onApprovalRequest: options.onApprovalRequest }
          : {}),
      };
      const result = await engine.run(input);
      if (!result.ok) {
        throw new Error(
          result.errorMessage ??
            `Engine '${preferred}' failed for node '${ctx.node.id}'`,
        );
      }
      return buildExecutorBridgeResult(preferred, ctx.node.readOnly === true, result.resultText);
    },
  };
}

function buildExecutorBridgeResult(
  engineId: DagEngineId,
  readOnly: boolean,
  resultText: string | undefined,
): DagNodeExecutorResult {
  const out: DagNodeExecutorResult = {};
  if (resultText !== undefined) {
    out.notes = resultText;
  }
  if (readOnly) {
    out.sharedContext = {
      engine: engineId,
      resultText: resultText ?? null,
    };
  }
  return out;
}

/**
 * Convenience adapter that always routes through a single
 * {@link CodingRuntimeSession} (typically AgentToolLoop / path-c).
 */
export function createRuntimeSessionDagExecutor(
  session: CodingRuntimeSession,
): DagNodeExecutor {
  return createHeterogeneousDagExecutor({
    engines: { "path-c": session },
  });
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

interface ActiveWorktree {
  nodeId: string;
  path: string;
  branch: string;
}

/**
 * Graph-driven parallel orchestrator: ready-wave scheduling, git worktree
 * isolation, independent verifier gate, conflict-safe sequential merge.
 */
export class DagWorktreeOrchestrator {
  async run(options: DagWorktreeOrchestratorOptions): Promise<DagRunResult> {
    const started = Date.now();
    const repoRoot = resolve(options.repoRoot);
    const maxConcurrency = Math.max(1, options.maxConcurrency ?? 3);
    const runId = newRunId();
    const integrationBranch =
      options.integrationBranch ?? `projectos/dag-integration/${runId}`;
    const runVerify =
      options.runVerifyCommand ??
      ((cwd: string, command: string) =>
        Promise.resolve(defaultVerifyCommand(cwd, command)));
    const runRuntime =
      options.runRuntimeVerification ?? runRuntimeVerification;

    const validation = validateTaskDag(options.nodes);
    if (!validation.ok) {
      return {
        success: false,
        integrationBranch,
        baseHeadSha: "",
        finalHeadSha: "",
        nodes: options.nodes.map((n) =>
          emptyNodeResult(n, {
            status: "failed",
            error: validation.error,
          }),
        ),
        durationMs: Math.max(1, Date.now() - started),
        sharedContext: {},
        error: validation.error,
      };
    }

    const inside = runGit(repoRoot, ["rev-parse", "--is-inside-work-tree"]);
    if (!inside.ok) {
      const error = `repoRoot is not a git repository: ${repoRoot}`;
      return {
        success: false,
        integrationBranch,
        baseHeadSha: "",
        finalHeadSha: "",
        nodes: options.nodes.map((n) =>
          emptyNodeResult(n, { status: "failed", error }),
        ),
        durationMs: Math.max(1, Date.now() - started),
        sharedContext: {},
        error,
      };
    }

    const baseHeadSha = requireGit(repoRoot, ["rev-parse", "HEAD"]);
    const currentBranch = requireGit(repoRoot, [
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ]);

    // Ensure integration branch exists and is checked out in the main worktree.
    const branchExists = runGit(repoRoot, [
      "rev-parse",
      "--verify",
      integrationBranch,
    ]).ok;
    if (!branchExists) {
      requireGit(repoRoot, ["branch", integrationBranch, baseHeadSha]);
    }
    if (currentBranch !== integrationBranch) {
      // Refuse to clobber a dirty main worktree.
      const dirty = runGit(repoRoot, ["status", "--porcelain"]);
      if (dirty.stdout.trim()) {
        const error =
          "Integration workspace has uncommitted changes; refuse to switch branch";
        return {
          success: false,
          integrationBranch,
          baseHeadSha,
          finalHeadSha: baseHeadSha,
          nodes: options.nodes.map((n) =>
            emptyNodeResult(n, { status: "failed", error }),
          ),
          durationMs: Math.max(1, Date.now() - started),
          sharedContext: {},
          error,
        };
      }
      requireGit(repoRoot, ["checkout", integrationBranch]);
    }

    const worktreeParent =
      options.worktreeParentDir ??
      mkdtempSync(join(tmpdir(), `pos-dag-${runId}-`));
    mkdirSync(worktreeParent, { recursive: true });

    const byId = new Map(options.nodes.map((n) => [n.id, n]));
    const results = new Map<string, DagNodeResult>();
    const contextStore = new Map<string, unknown>();
    const activeWorktrees: ActiveWorktree[] = [];
    /** Most recently merged coding node — used as conflict-repair "base" goal. */
    let lastMergedNodeId: string | null = null;
    /** Serializes merges so the integration branch is never corrupted. */
    let mergeChain: Promise<void> = Promise.resolve();

    const enqueueMerge = <T>(fn: () => Promise<T>): Promise<T> => {
      const run = mergeChain.then(fn, fn);
      mergeChain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    };

    const markSkippedDependents = (failedId: string, reason: string): void => {
      const queue = [failedId];
      const seen = new Set<string>();
      while (queue.length > 0) {
        const id = queue.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        for (const node of options.nodes) {
          if (!node.dependsOn.includes(id)) continue;
          if (results.has(node.id)) continue;
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: "skipped",
              error: `Skipped because dependency '${failedId}' did not merge: ${reason}`,
            }),
          );
          queue.push(node.id);
        }
      }
    };

    const removeWorktree = (wt: ActiveWorktree): void => {
      const removed = runGit(repoRoot, [
        "worktree",
        "remove",
        "--force",
        wt.path,
      ]);
      if (!removed.ok && existsSync(wt.path)) {
        try {
          rmSync(wt.path, { recursive: true, force: true });
        } catch {
          // best-effort
        }
        runGit(repoRoot, ["worktree", "prune"]);
      }
      // Drop the ephemeral node branch when safe (merged or abandoned).
      runGit(repoRoot, ["branch", "-D", wt.branch]);
    };

    const cleanupAllWorktrees = (): void => {
      while (activeWorktrees.length > 0) {
        const wt = activeWorktrees.pop()!;
        try {
          removeWorktree(wt);
        } catch {
          // best-effort
        }
      }
      try {
        if (
          options.worktreeParentDir === undefined &&
          existsSync(worktreeParent)
        ) {
          rmSync(worktreeParent, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    };

    const runNode = async (node: DagNodeSpec): Promise<void> => {
      if (options.signal?.aborted) {
        results.set(
          node.id,
          emptyNodeResult(node, {
            status: "failed",
            error: "Aborted",
          }),
        );
        markSkippedDependents(node.id, "Aborted");
        return;
      }

      const nodeStarted = Date.now();
      const engine = node.engine ?? "path-c";
      const branch = `projectos/dag/${runId}/${sanitizeBranchSegment(node.id)}`;
      const worktreePath = join(worktreeParent, sanitizeBranchSegment(node.id));
      const wt: ActiveWorktree = {
        nodeId: node.id,
        path: worktreePath,
        branch,
      };

      let integrationHeadSha = requireGit(repoRoot, ["rev-parse", "HEAD"]);

      try {
        // Always branch from the latest integration head.
        const add = runGit(repoRoot, [
          "worktree",
          "add",
          "-b",
          branch,
          worktreePath,
          integrationHeadSha,
        ]);
        if (!add.ok) {
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: "failed",
              durationMs: Math.max(1, Date.now() - nodeStarted),
              error: `Failed to create worktree: ${add.stderr || add.stdout}`,
              worktreePath,
            }),
          );
          markSkippedDependents(node.id, add.stderr || "worktree add failed");
          return;
        }
        activeWorktrees.push(wt);

        const sharedContext = buildSharedContextForNode(node, contextStore);
        let execResult: DagNodeExecutorResult | void;
        try {
          execResult = await options.executor.execute({
            node,
            worktreePath,
            integrationHeadSha,
            sharedContext,
            ...(options.signal ? { signal: options.signal } : {}),
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: "failed",
              durationMs: Math.max(1, Date.now() - nodeStarted),
              error: message,
              worktreePath,
              engine,
            }),
          );
          markSkippedDependents(node.id, message);
          return;
        }

        const notes =
          execResult && typeof execResult.notes === "string"
            ? execResult.notes
            : null;

        // ---- Read-only discovery path: share context, never merge ----
        if (node.readOnly) {
          const changed = listChangedFiles(worktreePath, integrationHeadSha);
          if (changed.length > 0) {
            // Discovery nodes must not leave code diffs. Soft-reset tracked edits.
            runGit(worktreePath, ["reset", "--hard", integrationHeadSha]);
            runGit(worktreePath, ["clean", "-fd"]);
          }
          if (execResult && "sharedContext" in execResult) {
            contextStore.set(node.id, execResult.sharedContext);
          } else if (notes) {
            contextStore.set(node.id, { notes });
          } else {
            contextStore.set(node.id, {
              title: node.title,
              prompt: node.prompt,
            });
          }
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: "completed",
              durationMs: Math.max(1, Date.now() - nodeStarted),
              changedFiles: [],
              verifierPassed: true,
              worktreePath,
              notes,
              engine,
            }),
          );
          return;
        }

        // ---- Commit local edits inside the worktree ----
        const preCommitChanged = listChangedFiles(
          worktreePath,
          integrationHeadSha,
        );
        if (preCommitChanged.length === 0) {
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: "empty_diff",
              durationMs: Math.max(1, Date.now() - nodeStarted),
              changedFiles: [],
              verifierPassed: false,
              worktreePath,
              error: "Node produced an empty diff (non-discovery nodes must edit files)",
              notes,
              engine,
            }),
          );
          markSkippedDependents(node.id, "empty diff");
          return;
        }

        // Ownership boundary check (pre-commit, against working tree).
        if (node.ownedPaths && node.ownedPaths.length > 0) {
          const violations = findOwnershipViolations(
            preCommitChanged,
            node.ownedPaths,
          );
          if (violations.length > 0) {
            results.set(
              node.id,
              emptyNodeResult(node, {
                status: "ownership_violation",
                durationMs: Math.max(1, Date.now() - nodeStarted),
                changedFiles: preCommitChanged,
                verifierPassed: false,
                worktreePath,
                error: `Edits outside ownedPaths: ${violations.join(", ")}`,
                conflictReason: `ownership: ${violations.join(", ")}`,
                notes,
                engine,
              }),
            );
            markSkippedDependents(node.id, "ownership violation");
            return;
          }
        }

        requireGit(worktreePath, ["add", "-A"]);
        // Ensure the worktree has identity for isolated CI sandboxes.
        runGit(worktreePath, ["config", "user.email", "dag-orchestrator@projectos.local"]);
        runGit(worktreePath, ["config", "user.name", "Dag Worktree Orchestrator"]);
        const commit = runGit(worktreePath, [
          "commit",
          "-m",
          `dag(${node.id}): ${node.title}`,
        ]);
        if (!commit.ok) {
          const message = commit.stderr || commit.stdout || "commit failed";
          const emptyLike = /nothing to commit|no changes added/i.test(message);
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: emptyLike ? "empty_diff" : "failed",
              durationMs: Math.max(1, Date.now() - nodeStarted),
              changedFiles: preCommitChanged,
              verifierPassed: false,
              worktreePath,
              error: `Commit failed: ${message}`,
              notes,
              engine,
            }),
          );
          markSkippedDependents(node.id, "commit failed");
          return;
        }

        const nodeCommitSha = requireGit(worktreePath, ["rev-parse", "HEAD"]);
        const changedFiles = listCommitChangedFiles(
          worktreePath,
          integrationHeadSha,
          nodeCommitSha,
        );

        // Re-check ownership against the committed tree (defense in depth).
        if (node.ownedPaths && node.ownedPaths.length > 0) {
          const violations = findOwnershipViolations(
            changedFiles,
            node.ownedPaths,
          );
          if (violations.length > 0) {
            results.set(
              node.id,
              emptyNodeResult(node, {
                status: "ownership_violation",
                durationMs: Math.max(1, Date.now() - nodeStarted),
                changedFiles,
                verifierPassed: false,
                worktreePath,
                error: `Edits outside ownedPaths: ${violations.join(", ")}`,
                conflictReason: `ownership: ${violations.join(", ")}`,
                notes,
                engine,
              }),
            );
            markSkippedDependents(node.id, "ownership violation");
            return;
          }
        }

        // ---- Independent verifier gate (inside the clean worktree) ----
        let verifierPassed = true;
        let verifierError: string | null = null;

        if (node.verifyCommand) {
          const verify = await runVerify(worktreePath, node.verifyCommand);
          if (!verify.ok) {
            verifierPassed = false;
            verifierError = `verifyCommand failed (status=${verify.status}): ${verify.stderr || verify.stdout || "non-zero exit"}`;
          }
        }

        if (verifierPassed && node.runtimeSpec) {
          const spec: RuntimeVerifierSpec = {
            ...node.runtimeSpec,
            cwd: worktreePath,
          };
          const runtime = await runRuntime(spec);
          if (!runtime.passed) {
            verifierPassed = false;
            verifierError =
              runtime.error ??
              `runtimeSpec verification failed (${runtime.assertions.filter((a) => !a.passed).length} assertion(s))`;
          }
        }

        // If neither verifyCommand nor runtimeSpec provided, the non-empty
        // diff + ownership checks alone constitute the gate.
        if (!verifierPassed) {
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: "verifier_rejected",
              durationMs: Math.max(1, Date.now() - nodeStarted),
              changedFiles,
              verifierPassed: false,
              worktreePath,
              error: verifierError,
              notes,
              engine,
            }),
          );
          markSkippedDependents(node.id, verifierError ?? "verifier rejected");
          return;
        }

        // ---- Conflict-safe sequential merge into integration ----
        const mergeOutcome = await enqueueMerge(async () => {
          // Refresh tip — earlier merges may have advanced HEAD.
          integrationHeadSha = requireGit(repoRoot, ["rev-parse", "HEAD"]);
          const merge = runGit(repoRoot, [
            "merge",
            "--no-ff",
            "-m",
            `Merge dag node ${node.id}: ${node.title}`,
            nodeCommitSha,
          ]);
          if (merge.ok) {
            const sha = requireGit(repoRoot, ["rev-parse", "HEAD"]);
            return {
              ok: true as const,
              reason: null as string | null,
              sha,
              conflictRepaired: false,
            };
          }

          const conflictReason =
            merge.stderr || merge.stdout || "merge conflict";
          const conflictedFiles = listConflictedFiles(repoRoot);

          // V22: Automatic merge-conflict self-repair via injectable callback.
          if (options.conflictResolver && conflictedFiles.length > 0) {
            const baseNode = lastMergedNodeId
              ? (byId.get(lastMergedNodeId) ?? null)
              : null;
            let repair: DagConflictResolverResult;
            try {
              repair = await options.conflictResolver({
                repoRoot,
                conflictedFiles,
                incomingNode: node,
                baseNode,
                incomingGoal: node.prompt,
                baseGoal: baseNode?.prompt ?? null,
                ...(options.signal ? { signal: options.signal } : {}),
              });
            } catch (err) {
              abortMergeState(repoRoot);
              return {
                ok: false as const,
                reason: `conflict self-repair threw: ${
                  err instanceof Error ? err.message : String(err)
                }`,
                sha: null as string | null,
                conflictRepaired: false,
              };
            }

            if (repair.ok) {
              const toStage =
                repair.resolvedFiles && repair.resolvedFiles.length > 0
                  ? repair.resolvedFiles
                  : conflictedFiles;
              for (const rel of toStage) {
                const staged = runGit(repoRoot, ["add", "--", rel]);
                if (!staged.ok) {
                  abortMergeState(repoRoot);
                  return {
                    ok: false as const,
                    reason: `conflict self-repair staging failed for ${rel}: ${
                      staged.stderr || staged.stdout
                    }`,
                    sha: null as string | null,
                    conflictRepaired: false,
                  };
                }
              }
              // Remaining unmerged paths → abort.
              const stillConflicted = listConflictedFiles(repoRoot);
              if (stillConflicted.length > 0) {
                abortMergeState(repoRoot);
                return {
                  ok: false as const,
                  reason: `conflict self-repair left unresolved: ${stillConflicted.join(", ")}`,
                  sha: null as string | null,
                  conflictRepaired: false,
                };
              }
              runGit(repoRoot, [
                "config",
                "user.email",
                "dag-orchestrator@projectos.local",
              ]);
              runGit(repoRoot, [
                "config",
                "user.name",
                "Dag Worktree Orchestrator",
              ]);
              const commit = runGit(repoRoot, [
                "commit",
                "-m",
                `Merge dag node ${node.id} (conflict self-repair): ${node.title}`,
              ]);
              if (!commit.ok) {
                abortMergeState(repoRoot);
                return {
                  ok: false as const,
                  reason: `conflict self-repair commit failed: ${
                    commit.stderr || commit.stdout
                  }`,
                  sha: null as string | null,
                  conflictRepaired: false,
                };
              }
              const sha = requireGit(repoRoot, ["rev-parse", "HEAD"]);
              return {
                ok: true as const,
                reason: repair.notes ?? null,
                sha,
                conflictRepaired: true,
              };
            }

            abortMergeState(repoRoot);
            return {
              ok: false as const,
              reason:
                repair.reason ||
                conflictReason ||
                "conflict self-repair declined",
              sha: null as string | null,
              conflictRepaired: false,
            };
          }

          abortMergeState(repoRoot);
          return {
            ok: false as const,
            reason: conflictReason,
            sha: null as string | null,
            conflictRepaired: false,
          };
        });

        if (!mergeOutcome.ok) {
          results.set(
            node.id,
            emptyNodeResult(node, {
              status: "conflict",
              durationMs: Math.max(1, Date.now() - nodeStarted),
              changedFiles,
              verifierPassed: true,
              worktreePath,
              error: mergeOutcome.reason,
              conflictReason: mergeOutcome.reason,
              notes,
              engine,
              conflictRepaired: false,
              postMergeVerifierPassed: null,
            }),
          );
          markSkippedDependents(node.id, mergeOutcome.reason ?? "conflict");
          return;
        }

        // V22: Post-merge DiffVerifier (after clean or repaired merge).
        let postMergeVerifierPassed: boolean | null = null;
        const postMergeVerify =
          options.postMergeDiffVerify ??
          (node.verifyCommand
            ? async (input: DagPostMergeDiffVerifyInput) => {
                const verify = await runVerify(
                  input.repoRoot,
                  node.verifyCommand!,
                );
                return {
                  ok: verify.ok,
                  ...(verify.ok
                    ? {}
                    : {
                        error: `post-merge verifyCommand failed (status=${verify.status}): ${
                          verify.stderr || verify.stdout || "non-zero exit"
                        }`,
                      }),
                };
              }
            : undefined);

        if (postMergeVerify) {
          const post = await postMergeVerify({
            repoRoot,
            node,
            mergeCommitSha: mergeOutcome.sha!,
            changedFiles,
            conflictRepaired: mergeOutcome.conflictRepaired,
          });
          postMergeVerifierPassed = post.ok;
          if (!post.ok) {
            // Soft-fail the node: merge already landed, but gate failed —
            // mark verifier_rejected so dependents skip; leave tree as-is
            // (caller may reset). Prefer not to rewrite history here.
            results.set(
              node.id,
              emptyNodeResult(node, {
                status: "verifier_rejected",
                durationMs: Math.max(1, Date.now() - nodeStarted),
                changedFiles,
                verifierPassed: false,
                mergeCommitSha: mergeOutcome.sha,
                worktreePath,
                error: post.error ?? "post-merge DiffVerifier failed",
                notes,
                engine,
                conflictRepaired: mergeOutcome.conflictRepaired,
                postMergeVerifierPassed: false,
              }),
            );
            markSkippedDependents(
              node.id,
              post.error ?? "post-merge DiffVerifier failed",
            );
            return;
          }
        }

        // Publish optional post-merge context for dependents.
        if (execResult && "sharedContext" in execResult) {
          contextStore.set(node.id, execResult.sharedContext);
        }

        lastMergedNodeId = node.id;

        results.set(
          node.id,
          emptyNodeResult(node, {
            status: "merged",
            durationMs: Math.max(1, Date.now() - nodeStarted),
            changedFiles,
            verifierPassed: true,
            mergeCommitSha: mergeOutcome.sha,
            worktreePath,
            notes,
            engine,
            conflictRepaired: mergeOutcome.conflictRepaired,
            postMergeVerifierPassed,
          }),
        );
      } finally {
        const idx = activeWorktrees.findIndex((w) => w.nodeId === node.id);
        if (idx >= 0) {
          const [wtRecord] = activeWorktrees.splice(idx, 1);
          if (wtRecord) {
            try {
              removeWorktree(wtRecord);
            } catch {
              // guaranteed best-effort cleanup
            }
          }
        } else if (existsSync(worktreePath)) {
          // Worktree add may have partially succeeded without tracking.
          try {
            runGit(repoRoot, ["worktree", "remove", "--force", worktreePath]);
          } catch {
            try {
              rmSync(worktreePath, { recursive: true, force: true });
            } catch {
              // ignore
            }
          }
        }
      }
    };

    try {
      const pending = new Set(options.nodes.map((n) => n.id));

      while (pending.size > 0) {
        if (options.signal?.aborted) {
          for (const id of pending) {
            const node = byId.get(id)!;
            if (!results.has(id)) {
              results.set(
                id,
                emptyNodeResult(node, {
                  status: "failed",
                  error: "Aborted",
                }),
              );
            }
          }
          break;
        }

        const ready: DagNodeSpec[] = [];
        for (const id of pending) {
          if (results.has(id)) continue;
          const node = byId.get(id)!;
          const depsOk = node.dependsOn.every((dep) => {
            const depResult = results.get(dep);
            if (!depResult) return false;
            return (
              depResult.status === "merged" || depResult.status === "completed"
            );
          });
          if (depsOk) ready.push(node);
        }

        // Nodes whose deps failed are already marked skipped by
        // markSkippedDependents; drop them from pending.
        for (const id of [...pending]) {
          if (results.has(id)) pending.delete(id);
        }

        if (ready.length === 0) {
          if (pending.size === 0) break;
          // Deadlock / unresolved deps — mark remaining failed.
          for (const id of pending) {
            const node = byId.get(id)!;
            results.set(
              node.id,
              emptyNodeResult(node, {
                status: "failed",
                error: "Dependencies never became ready",
              }),
            );
          }
          break;
        }

        // Bound concurrency within the ready wave.
        for (let i = 0; i < ready.length; i += maxConcurrency) {
          const wave = ready.slice(i, i + maxConcurrency);
          await Promise.all(wave.map((node) => runNode(node)));
          for (const node of wave) {
            pending.delete(node.id);
          }
        }
      }

      const finalHeadSha = requireGit(repoRoot, ["rev-parse", "HEAD"]);
      const nodeResults = validation.order.map(
        (id) =>
          results.get(id) ??
          emptyNodeResult(byId.get(id)!, {
            status: "failed",
            error: "Missing result",
          }),
      );

      const success = nodeResults.every(
        (n) => n.status === "merged" || n.status === "completed",
      );

      const sharedContext: Record<string, unknown> = {};
      for (const [id, value] of contextStore) {
        sharedContext[id] = value;
      }

      return {
        success,
        integrationBranch,
        baseHeadSha,
        finalHeadSha,
        nodes: nodeResults,
        durationMs: Math.max(1, Date.now() - started),
        sharedContext,
        error: success
          ? null
          : nodeResults.find((n) => n.error)?.error ?? "DAG run incomplete",
      };
    } finally {
      cleanupAllWorktrees();
    }
  }
}

export function createDagWorktreeOrchestrator(): DagWorktreeOrchestrator {
  return new DagWorktreeOrchestrator();
}
