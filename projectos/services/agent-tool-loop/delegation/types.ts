/**
 * V5-3: Sub-agent task delegation types for AgentToolLoop.
 *
 * Opt-in via `AgentToolLoopOptions.delegation`. Off by default.
 */

import type {
  AgentFileDiffRecord,
  AgentToolLoopBudget,
  AgentToolLoopDelegationOptions,
} from "../types.js";

export type { AgentToolLoopDelegationOptions };

/** Research explores read-only; coding mutates inside an isolated worktree. */
export type SubagentMode = "research" | "coding";

export type SubagentTaskStatus =
  | "completed"
  | "failed"
  | "aborted"
  | "budget_exhausted"
  | "conflict"
  | "depth_exceeded"
  | "ownership_conflict";

export interface SubagentTaskSpec {
  /** Stable id within the parent delegation call (unique per batch). */
  id: string;
  /** Prompt / goal for the child AgentToolLoop. */
  prompt: string;
  mode: SubagentMode;
  /**
   * Workspace-relative ownership fence. Required for coding mode.
   * Used as the isolated worktree ownedPaths boundary.
   */
  ownedPaths?: string[];
  /** Optional per-task budget overrides (still capped by inherited parent share). */
  budget?: AgentToolLoopBudget;
}

export interface SubagentUsage {
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
}

export interface SubagentTaskResult {
  id: string;
  mode: SubagentMode;
  status: SubagentTaskStatus;
  summary: string;
  childRunId: string;
  changedFiles: string[];
  /** Unified diff of owned-path changes (coding mode). */
  patch?: string;
  conflictFiles?: string[];
  worktreeId?: string;
  usage: SubagentUsage;
  durationMs: number;
  error?: string;
  /** Diff records collected from the child loop (when available). */
  fileDiffs?: AgentFileDiffRecord[];
  /** Whether owned changes were applied back into the parent workspace. */
  applied?: boolean;
}

export interface ChildBudgetShare {
  maxTurns: number;
  maxToolCalls: number;
  maxWallClockMs: number;
  maxTokens?: number;
}

export interface ResolvedDelegationConfig {
  enabled: boolean;
  maxParallel: number;
  maxDepth: number;
  depth: number;
  resolveChildModel?: AgentToolLoopDelegationOptions["resolveChildModel"];
  runChild?: AgentToolLoopDelegationOptions["runChild"];
}

export const DEFAULT_DELEGATION_MAX_PARALLEL = 3;
export const DEFAULT_DELEGATION_MAX_DEPTH = 1;

export interface DelegationBatchResult {
  results: SubagentTaskResult[];
  /** Files that conflicted across coding children (safe abort; parent untouched). */
  conflictFiles: string[];
  /** True when every child completed successfully and coding merges applied. */
  ok: boolean;
  /** Aggregate usage across children. */
  usage: SubagentUsage;
}
