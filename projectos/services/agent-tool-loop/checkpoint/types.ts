/**
 * Durable checkpoint models for long-running AgentToolLoop sessions (AG-07).
 *
 * Standalone under `checkpoint/` so parallel V3 threads can land without
 * touching loop-engine, watchdog, sandbox, or context modules.
 */

import type { AgentLoopMessage, AgentToolCallRequest, AgentToolCallResult } from "../types.js";
import type { TaskPlan } from "../planning/types.js";
import type { CompactedSessionSummary } from "../compaction/types.js";

/** Optional Git workspace anchor captured with a checkpoint. */
export interface CheckpointGitAnchor {
  headSha?: string;
  stashRef?: string;
  /** Relative paths that were dirty when the checkpoint was taken. */
  dirtyFiles?: string[];
}

export interface CheckpointTokenUsage {
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
}

/**
 * One verified step in the append-only journal.
 * Mutating tool results carry a stable `sideEffectId` so resume can skip them.
 */
export interface CheckpointStepRecord {
  /** Monotonic step index (1-based). */
  step: number;
  /** Wall-clock ISO timestamp when the step was verified durable. */
  verifiedAt: string;
  /** Conversation messages after this step completed. */
  messages: AgentLoopMessage[];
  /** Tool calls requested by the model in this step (if any). */
  toolCalls?: AgentToolCallRequest[];
  /** Tool results produced in this step (if any). */
  toolResults?: AgentToolCallResult[];
  /** Active TaskPlan snapshot after this step (AG-04). */
  taskPlan?: TaskPlan | null;
  /** Latest compaction summary after this step (AG-05), if any. */
  compactionSummary?: CompactedSessionSummary | null;
  /** Cumulative token / tool usage through this step. */
  tokenUsage: CheckpointTokenUsage;
  /** Optional Git anchor for workspace consistency checks. */
  gitAnchor?: CheckpointGitAnchor;
  /**
   * Stable ids of mutating side effects completed in this step.
   * Resume must not re-execute these.
   */
  completedSideEffectIds?: string[];
  /** Free-form notes (model finish reason, stop, etc.). */
  meta?: Record<string, unknown>;
}

/** Atomic latest-snapshot JSON written after each verified step. */
export interface CheckpointSnapshot {
  version: 1;
  runId: string;
  projectId?: string;
  workspaceRoot?: string;
  /** Highest verified step index. */
  lastVerifiedStep: number;
  updatedAt: string;
  /** Full state mirrored from the last verified journal entry. */
  state: CheckpointStepRecord;
  /** Ordered list of all completed mutating side-effect ids through lastVerifiedStep. */
  completedSideEffectIds: string[];
  status: "running" | "completed" | "aborted" | "failed";
  stopReason?: string;
}

export interface CheckpointStoreOptions {
  /**
   * Workspace / project root used to resolve the default state directory
   * (`.projectos/runs/<runId>/`). Ignored when `stateDirectory` is set.
   */
  workspaceRoot?: string;
  /**
   * Absolute path of the run state directory. When omitted, defaults to
   * `<workspaceRoot>/.projectos/runs/<runId>/`.
   */
  stateDirectory?: string;
  runId: string;
  projectId?: string;
  /** Optional clock for tests. */
  now?: () => string;
}

export interface LoadJournalResult {
  steps: CheckpointStepRecord[];
  /** True when a trailing corrupt / partial JSONL line was discarded. */
  recoveredCorruptTrailingLine: boolean;
  /** Raw discarded trailing fragment, if any. */
  discardedTrailingFragment?: string;
}

export interface NativeResumeOptions {
  /** Workspace root (used when constructing a store if `store` is omitted). */
  workspaceRoot?: string;
  /** Absolute run state directory override. */
  stateDirectory?: string;
  projectId?: string;
  /** Existing store instance (preferred in tests). */
  store?: import("./store.js").CheckpointStore;
  /**
   * Roll back to this verified step (inclusive) before resume.
   * When omitted, uses the latest verified checkpoint.
   */
  rollbackToStep?: number;
  signal?: AbortSignal;
  /**
   * Continues execution from the reconstructed state.
   * Must not re-run side effects already listed in `completedSideEffectIds`.
   */
  continueFrom: (ctx: NativeResumeContext) => Promise<NativeResumeContinueResult>;
}

export interface NativeResumeContext {
  runId: string;
  /** Inclusive step to continue after (already verified on disk). */
  resumeAfterStep: number;
  /** Next step index the runner should assign. */
  nextStep: number;
  messages: AgentLoopMessage[];
  taskPlan: TaskPlan | null;
  compactionSummary: CompactedSessionSummary | null;
  tokenUsage: CheckpointTokenUsage;
  gitAnchor?: CheckpointGitAnchor;
  /** All mutating side effects already durable — must not be repeated. */
  completedSideEffectIds: ReadonlySet<string>;
  snapshot: CheckpointSnapshot;
  store: import("./store.js").CheckpointStore;
  signal?: AbortSignal;
}

export interface NativeResumeContinueResult {
  status: "completed" | "aborted" | "failed" | "running";
  stopReason?: string;
  /** Highest step verified during this resume session. */
  lastVerifiedStep: number;
  /** Side effects executed during resume (must not overlap prior ids). */
  executedSideEffectIds?: string[];
  error?: string;
}

export interface NativeResumeResult {
  runId: string;
  resumedFromStep: number;
  nextStep: number;
  status: NativeResumeContinueResult["status"];
  stopReason?: string;
  lastVerifiedStep: number;
  completedSideEffectIds: string[];
  executedSideEffectIds: string[];
  duplicateSideEffectsAvoided: number;
  error?: string;
}

/** Classification of a provider / network fault for retry policy. */
export type RetryableFaultKind =
  | "rate_limit"
  | "server_error"
  | "network"
  | "abort"
  | "non_retryable";

export interface RetryFault {
  kind: RetryableFaultKind;
  status?: number;
  message: string;
  /** Raw Retry-After header value when present. */
  retryAfterHeader?: string;
  /** Original error / response for provider-fallback hooks. */
  cause?: unknown;
}

export interface RetryPolicy {
  maxAttempts: number;
  /** Base delay for exponential backoff (ms). */
  baseDelayMs: number;
  /** Cap on a single backoff sleep (ms). */
  maxDelayMs: number;
  /** Absolute max wait when honoring Retry-After (ms). */
  maxRetryAfterMs: number;
  /** Full-jitter factor in [0, 1]; 1 = full jitter. */
  jitterRatio: number;
}

export const DEFAULT_CHECKPOINT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 6,
  baseDelayMs: 100,
  maxDelayMs: 30_000,
  maxRetryAfterMs: 60_000,
  jitterRatio: 1,
};

export interface ProviderFallbackHook {
  /**
   * Called after a retryable fault exhausts (or optionally mid-retry).
   * Return a new operation to switch providers, or null to keep failing.
   */
  onProviderFault: (fault: RetryFault, attempt: number) => Promise<(() => Promise<unknown>) | null>;
}

export interface WithRetryOptions<T> {
  policy?: Partial<RetryPolicy>;
  signal?: AbortSignal;
  /** Injectable sleep for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Injectable RNG in [0, 1) for deterministic jitter tests. */
  random?: () => number;
  /** Map thrown values / results into RetryFault; return null when success path. */
  classify?: (error: unknown) => RetryFault | null;
  /** Optional provider-fallback after final failure (or when hook returns early). */
  providerFallback?: ProviderFallbackHook;
  /** Invoked before each sleep with the computed delay. */
  onRetry?: (info: {
    attempt: number;
    delayMs: number;
    fault: RetryFault;
  }) => void;
  operation: () => Promise<T>;
}

export interface WithRetryResult<T> {
  value: T;
  attempts: number;
  delaysMs: number[];
  faults: RetryFault[];
  usedProviderFallback: boolean;
}
