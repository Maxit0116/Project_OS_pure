/**
 * AG-08 Stuck-loop breaker & hung subprocess watchdog (standalone hooks).
 *
 * Import from `projectos/services/agent-tool-loop/watchdog` (or the parent
 * agent-tool-loop barrel). Wire into tool execution wrappers / shell runners
 * without coupling to checkpoint, sandbox, or eval packages.
 */

export {
  StuckLoopBreaker,
  createStuckLoopBreaker,
  fingerprintToolObservation,
  normalizeText,
} from "./stuck-loop-breaker.js";

/** V7-1 alias — one canonical stuck-loop implementation. */
export {
  StuckLoopBreaker as StuckLoopDetector,
  createStuckLoopBreaker as createStuckLoopDetector,
} from "./stuck-loop-breaker.js";

export {
  DeadEndCircuitBreaker,
  createDeadEndCircuitBreaker,
  normalizeEditSignature,
  normalizeBashCommand,
  normalizeProbeOutput,
  fingerprintBashProbe,
  hasSoftFailureSignal,
  looksLikeVerificationCommand,
} from "./dead-end-circuit-breaker.js";
export type {
  DeadEndCircuitBreakerOptions,
  DeadEndEditBlock,
  DeadEndEditBlockReason,
  DeadEndEditSliceWarning,
  DeadEndBashPivot,
  DeadEndBashPivotKind,
  DeadEndBashBlock,
  DeadEndBashBlockReason,
} from "./dead-end-circuit-breaker.js";

export {
  DeadEndRollbackCheckpoint,
  createDeadEndRollbackCheckpoint,
  pruneRevertedTurnsOnRollback,
  assertOpenAiCompatibleMessagePairing,
  isCanonicalRepoTestCommand,
} from "./dead-end-rollback.js";
export type {
  DeadEndRollbackCheckpointOptions,
  DeadEndRollbackAction,
  DeadEndRollbackResult,
  DeadEndRollbackBackend,
} from "./dead-end-rollback.js";

export {
  startWatchedProcess,
  runWatchedProcess,
  fingerprintCommand,
  listProcessGroupPids,
  pidAlive,
  DEFAULT_EXIT_DRAIN_MS,
} from "./process-watchdog.js";

export type {
  ToolCallObservation,
  StuckLoopReason,
  StuckLoopInterventionKind,
  StuckLoopDiagnosticReport,
  StuckLoopIntervention,
  StuckLoopBreakerOptions,
  ProcessRunMode,
  ProcessWatchdogStopReason,
  ProcessCleanupMode,
  ProcessWatchdogOptions,
  ProcessWatchdogResult,
  ProcessWatchdogHandle,
} from "./types.js";
