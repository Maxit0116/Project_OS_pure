/**
 * AG-07 Durable Checkpointing & Crash / Rate-Limit Resume.
 *
 * Strict ownership: this directory only. Parallel V3 threads own watchdog,
 * sandbox, and context — do not import those modules from here.
 */

export {
  CheckpointStore,
  resolveRunStateDirectory,
  mergeGitAnchor,
} from "./store.js";

export {
  nativeResume,
  loadResumeState,
  shouldSkipSideEffect,
  CheckpointResumeError,
} from "./resume.js";

export {
  withTransientRetry,
  cancellableSleep,
  computeBackoffDelayMs,
  parseRetryAfterMs,
  mergeRetryPolicy,
  classifyProviderError,
  isRetryableFault,
  CheckpointRetryAbortedError,
  CheckpointRetryExhaustedError,
} from "./retry.js";

export { DEFAULT_CHECKPOINT_RETRY_POLICY } from "./types.js";

export type {
  CheckpointGitAnchor,
  CheckpointTokenUsage,
  CheckpointStepRecord,
  CheckpointSnapshot,
  CheckpointStoreOptions,
  LoadJournalResult,
  NativeResumeOptions,
  NativeResumeContext,
  NativeResumeContinueResult,
  NativeResumeResult,
  RetryableFaultKind,
  RetryFault,
  RetryPolicy,
  ProviderFallbackHook,
  WithRetryOptions,
  WithRetryResult,
} from "./types.js";
