import { join } from "node:path";

import type { AgentRunEvent } from "../../contracts/events.js";
import {
  createBuiltinToolsWithMcp,
  createToolsForProfile,
} from "./builtins.js";
import {
  DEFAULT_AGENT_TOOL_PROFILE,
  resolveAgentToolProfile,
} from "./tool-profile.js";
import {
  appendRepoMapToSystemPrompt,
  appendTurnToCompactionState,
  applyCompactionToMessages,
  buildInjectedRepoMap,
  createCodeGraphHookTools,
  createCompactionHook,
  createPlanningHook,
  resolveLoopHooks,
} from "./context/loop-hooks.js";
import type { CompactionSessionState } from "./compaction/types.js";
import {
  createDelegationTools,
  resolveDelegationConfig,
  SubagentWorktreeCoordinator,
} from "./delegation/index.js";
import {
  appendCheckpointStep,
  createDurabilityRuntime,
  filterToolCallsForResume,
  resolveDurabilityHooks,
  sideEffectIdForToolCall,
  tryHydrateFromCheckpoint,
  type DurabilityRuntime,
} from "./durability/index.js";
import type { AgentToolLoopDurabilityMeta } from "./durability/types.js";
import {
  RunBudgetGuard,
  buildCacheablePrefix,
  canonicalizeTools,
  createModelTieringRuntime,
  createRoutedAgentToolLoopModel,
  inferModelPhase,
  PromptCacheTelemetryTracker,
  resolveModelTieringHook,
} from "./model-tiering/index.js";
import type { ModelPhase } from "./model-tiering/types.js";
import {
  AgentToolRegistry,
  mergeToolDefinitions,
} from "./tool-registry.js";
import {
  TrajectoryRecorder,
  summarizeToolResultForModel,
} from "./trajectory.js";
import {
  DEFAULT_CODING_SYSTEM_PROMPT,
  codingDisciplineEvent,
  createCodingDisciplineState,
  markExploreToEditInjected,
  markPreFinishVerificationInjected,
  nudgeMessageFor,
  observeToolResultsForDiscipline,
  resolveCodingDiscipline,
  shouldInjectExploreToEditNudge,
  shouldInjectPreFinishVerificationNudge,
} from "./coding-discipline/index.js";
import {
  maybeCompactContextMessages,
  type CompactorMessage,
  type ContextCompactorConfig,
} from "../harness/context-compactor.js";
import {
  maybeCompactLongHorizonContext,
  resolveLongHorizonCompactionConfig,
  type LongHorizonCompactionConfig,
  type ResolvedLongHorizonCompactionConfig,
} from "./context/compactor.js";
import {
  aggregateExploreSubagentUsage,
  appendExplorePromptHint,
  createExploreCodebaseTool,
  resolveEnableExploreSubagent,
  type ExploreSubagentUsage,
} from "../harness/explore-subagent.js";
import { resolveCompletionAndCheckpointGuard } from "../harness/completion-and-checkpoint-guard.js";
import {
  classifyTestCommand,
  createActualDiffRequiredPathGateState,
  evaluateActualDiffRequiredPathGate,
  listActualWorkspaceDiffPaths,
  lockImmutableGoldenCheckpoint,
  shouldLockGoldenFromCommand,
} from "./completion-and-checkpoint-guard.js";
import {
  buildMidRunDiagnosticPivotMessage,
  createMidRunDiagnosticPivotState,
  observeMidRunBashVerification,
  resetMidRunPivotStreakOnSourceEdit,
  shouldInjectMidRunDiagnosticPivot,
} from "./mid-run-diagnostic-pivot.js";
import {
  commitCleanContextCriticInjection,
  createCleanContextMidRunCriticState,
  readFailingSourceSlice,
  runCleanContextMidRunCritic,
  shouldRunCleanContextMidRunCritic,
  type CleanContextMidRunCriticDeps,
} from "./clean-context-mid-run-critic.js";
import {
  buildHangAntiPatterns,
  buildHangCriticFailingOutput,
  createHangToCriticState,
  isNonMutatingBashProbe,
  markHangCriticFired,
  noteHangKill,
  noteNonMutatingBashProbe,
  noteSourceEditForHangEscalation,
  shouldEscalateHangToCleanContextCritic,
} from "./hang-to-critic-escalation.js";
import {
  createRequirementCoverageGateState,
  evaluateRequirementCoverageGate,
  reconcileEditedFilesFromGit,
  requirementCoverageGateEvent,
} from "./requirement-coverage-gate.js";
import {
  buildHypothesisPivotMessage,
  createHypothesisPivotState,
  extractAssertionDiff,
  hypothesisPivotEvent,
  observeHypothesisPivotEdit,
  observeHypothesisPivotFailingOutput,
  shouldInjectHypothesisPivot,
} from "./assertion-diff-hypothesis-pivot.js";
import {
  createPostGreenStopGuardState,
  evaluatePostGreenStopGuard,
  isRequirementCoverageSatisfied,
  maybeRestoreLastGreenSnapshot,
  observeOfficialVerificationGreen,
  observePostGreenEdit,
  observePostGreenRegression,
  postGreenStopGuardEvent,
  type PostGreenCaptureSnapshotFn,
  type PostGreenRestoreSnapshotFn,
} from "./post-green-stop-guard.js";
import {
  createLastGreenRecoveryState,
  evaluatePostGreenAdHocFailureNudge,
  lastGreenRecoveryEvent,
  maybeRestoreLastGreenOnTerminal,
  observeDirtiedAfterGreen,
  observeLastGreenVerification,
} from "./last-green-recovery.js";
import {
  createMidLoopCoverageNudgeState,
  evaluateMidLoopCoverageNudge,
  midLoopCoverageNudgeEvent,
} from "./mid-loop-coverage-nudge.js";
import {
  collectMissingTypesDiagnosticText,
  createMissingTypesPivotState,
  evaluateMissingTypesPivot,
  missingTypesPivotEvent,
} from "./missing-types-pivot.js";
import {
  buildCrossFileCriticEnrichment,
  createCrossFileTunnelPivotState,
  crossFileTunnelPivotEvent,
  evaluateCrossFileTunnelPivot,
  observeCrossFileTunnelEdits,
  observeCrossFileTunnelVerification,
} from "./cross-file-tunnel-pivot.js";
import {
  createParallelReadTelemetry,
  executeToolCallsWithParallelReads,
} from "./parallel-readonly-batch.js";
import {
  IMPORT_SYMBOL_DIAG_HINT_LIMIT,
  IMPORT_SYMBOL_DIAG_HINT_MARKER,
  extractImportOrSymbolDiagnostics,
  formatImportSymbolDiagEvent,
  prunePromptForTaskDomain,
  pruneToolGuidanceAppendices,
  type TaskPromptDomain,
} from "./prompt-domain-pruner.js";
import {
  captureGitSnapshot,
  rollbackToSnapshot,
} from "./sandbox/git-snapshot.js";
import { fingerprintTestFailureOutput } from "../harness/bash-test-watchdog.js";
import { isSchemaValidationToolFailure } from "./tool-schema-validate.js";
import {
  createEditOscillationState,
  observeEditOscillationTests,
  observeSuccessfulEditHash,
} from "./edit-oscillation-breaker.js";
import {
  accumulateAdaptivePressureTelemetry,
  applyAdaptivePressureToLoopMessages,
  createAdaptivePressureLoopTelemetry,
} from "./x6-adaptive-turn-pressure.js";
import {
  appendSymbolGraphToPivot,
  collectSymbolGraphSiblingPaths,
  createLazyCapabilityBridgeRuntime,
  disposeLazyCapabilityBridge,
  lazyGetImpactedSymbolsContext,
  lazyGetTurnOneRepoExperience,
  lazyRecordRunExperience,
  lazyVerifyRuntimeIfApplicable,
  normalizeChangedPaths,
  type LazyCapabilityBridgeRuntime,
} from "./x6-capability-bridge.js";
import { resolveProtectedPaths } from "./protected-files.js";
import { ensureExternalAgentScratch } from "./scratch-root.js";
import {
  appendRepoBootstrapToSystemPrompt,
  buildRepoBootstrapInjection,
  createX2AdoptionCounters,
  recordX2PrefixHash,
  resolveRepoBootstrapHook,
  resolveX2PromptCacheBudget,
  resolveX2TimeMachineSteering,
  type X2AdoptionCounters,
  type X2PromptCacheBudgetRuntime,
  type X2TimeMachineSteeringRuntime,
} from "./x2-adoption.js";
import type {
  AgentFileDiffRecord,
  AgentLoopMessage,
  AgentToolCallRequest,
  AgentToolCallResult,
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolLoopModel,
  AgentToolLoopOptions,
  AgentToolLoopRouteSignals,
  AgentToolLoopResult,
  AgentToolLoopTurnRecord,
  AgentVerificationRecord,
} from "./types.js";
import type { VerificationReport } from "./verifier/types.js";
import {
  buildCleanContextRepairPrompt,
  buildDeterministicRepairPrompt,
  buildPostRollbackPivotBrief,
  buildSpecVerifierRepairPrompt,
  canInjectPostEditRepair,
  cleanContextDiffVerifierFromRouter,
  createPostEditVerifierState,
  emptySpecVerifierMetrics,
  formatVerificationReportSummary,
  isWorkspaceEditToolName,
  listWorkspaceFilesForDiagnosis,
  resolvePostEditVerifier,
  runCleanContextDiagnosis,
  runSpecVerifier,
  runWorkspaceVerification,
  shouldRunPostEditVerifier,
  shouldRunSpecVerifier,
  verifierMetricsFromEvents,
  snapshotWorkspaceFiles,
  workspaceHasChangesSince,
  type CleanContextDiagnosisDeps,
  type SpecVerifierMetrics,
} from "./verifier/index.js";
import {
  ZERO_DIFF_FINISH_NUDGE,
  ZERO_DIFF_NUDGE_LIMIT,
  createZeroDiffFinishGateState,
  markZeroDiffFinishNudgeInjected,
  observeBashMutationForZeroDiffGate,
  observeEditPathsForZeroDiffGate,
  resolveZeroDiffFinishGate,
  shouldInjectZeroDiffFinishNudge,
  zeroDiffFinishGateEvent,
} from "./zero-diff-finish-gate.js";
import {
  createDeadEndCircuitBreaker,
  looksLikeVerificationCommand,
  type DeadEndCircuitBreaker,
} from "./watchdog/dead-end-circuit-breaker.js";
import {
  createDeadEndRollbackCheckpoint,
  pruneRevertedTurnsOnRollback,
  type DeadEndRollbackCheckpoint,
} from "./watchdog/dead-end-rollback.js";
import {
  armFinishRepairGrace,
  createFinishRepairGraceState,
  evaluateTokenBudgetExhaustion,
  normalizeAgentStopReason,
  shouldAutoArmFinishRepairGrace,
} from "./effective-token-budget.js";

const POST_FINAL_EDIT_VERIFY_NUDGE =
  "V20: you edited runtime source after the last full verification pass. " +
  "Before finishing, run ONE consolidated end-to-end check covering every " +
  "endpoint (HTTP + SSE stream delivery/closure with AbortController/" +
  "timeout so res.text() never hangs + graceful SIGTERM drain) — do not " +
  "stop after a partial probe or spin on ad-hoc retries.";

const BEHAVIORAL_RUNTIME_VERIFY_NUDGE =
  "V20 behavioral verification: DiffVerifier only ran syntax checks " +
  "(node --check) — that is not enough after editing an HTTP/SSE server. " +
  "Run ONE consolidated runtime probe after your final edit: hit HTTP " +
  "routes, read/close the SSE stream with AbortController/timeout, and " +
  "verify graceful SIGTERM drain. If official workspace tests already " +
  "pass, run them once and stop immediately.";

function resolveAdaptiveTurnPressureOption(
  options: Pick<AgentToolLoopOptions, "adaptiveTurnPressure" | "includeBuiltins">,
): { enabled: boolean; contextTokenBudget?: number } {
  const raw = options.adaptiveTurnPressure;
  const defaultOn = options.includeBuiltins !== false;
  if (raw === false) return { enabled: false };
  if (raw === undefined) return { enabled: defaultOn };
  if (raw === true) return { enabled: true };
  return {
    enabled: raw.enabled !== false,
    ...(raw.contextTokenBudget !== undefined
      ? { contextTokenBudget: raw.contextTokenBudget }
      : {}),
  };
}

function resolveCapabilityBridgeOption(
  options: Pick<AgentToolLoopOptions, "capabilityBridge" | "includeBuiltins">,
): {
  enabled: boolean;
  bridgeOptions?: NonNullable<
    Exclude<AgentToolLoopOptions["capabilityBridge"], boolean>
  >["bridgeOptions"];
  runtimeVerifyCheck?: NonNullable<
    Exclude<AgentToolLoopOptions["capabilityBridge"], boolean>
  >["runtimeVerifyCheck"];
} {
  const raw = options.capabilityBridge;
  const defaultOn = options.includeBuiltins !== false;
  if (raw === false) return { enabled: false };
  if (raw === undefined) return { enabled: defaultOn };
  if (raw === true) return { enabled: true };
  return {
    enabled: raw.enabled !== false,
    ...(raw.bridgeOptions ? { bridgeOptions: raw.bridgeOptions } : {}),
    ...(raw.runtimeVerifyCheck
      ? { runtimeVerifyCheck: raw.runtimeVerifyCheck }
      : {}),
  };
}

function resolveEditOscillationBreakerOption(
  options: Pick<
    AgentToolLoopOptions,
    "editOscillationBreaker" | "includeBuiltins"
  >,
): boolean {
  if (options.editOscillationBreaker === false) return false;
  if (options.editOscillationBreaker === true) return true;
  return options.includeBuiltins !== false;
}

function resolveDeadEndCircuitBreaker(
  options: Pick<AgentToolLoopOptions, "deadEndCircuitBreaker" | "includeBuiltins">,
): DeadEndCircuitBreaker | null {
  const raw = options.deadEndCircuitBreaker;
  const defaultOn = options.includeBuiltins !== false;
  if (raw === false) return null;
  if (raw === undefined) {
    return defaultOn ? createDeadEndCircuitBreaker() : null;
  }
  if (raw === true) return createDeadEndCircuitBreaker();
  if (raw.enabled === false) return null;
  return createDeadEndCircuitBreaker({
    ...(raw.identicalEditThreshold !== undefined
      ? { identicalEditThreshold: raw.identicalEditThreshold }
      : {}),
    ...(raw.repetitiveBashThreshold !== undefined
      ? { repetitiveBashThreshold: raw.repetitiveBashThreshold }
      : {}),
    ...(raw.noEditBashHardBlockThreshold !== undefined
      ? { noEditBashHardBlockThreshold: raw.noEditBashHardBlockThreshold }
      : {}),
    ...(raw.zeroEditExit0SoftThreshold !== undefined
      ? { zeroEditExit0SoftThreshold: raw.zeroEditExit0SoftThreshold }
      : {}),
    ...(raw.zeroEditExit0HardThreshold !== undefined
      ? { zeroEditExit0HardThreshold: raw.zeroEditExit0HardThreshold }
      : {}),
    ...(raw.failingCommandHardBlockThreshold !== undefined
      ? {
          failingCommandHardBlockThreshold:
            raw.failingCommandHardBlockThreshold,
        }
      : {}),
    ...(raw.failingSignatureHardBlockThreshold !== undefined
      ? {
          failingSignatureHardBlockThreshold:
            raw.failingSignatureHardBlockThreshold,
        }
      : {}),
    ...(raw.maxFailingTestEscalations !== undefined
      ? { maxFailingTestEscalations: raw.maxFailingTestEscalations }
      : {}),
  });
}

/**
 * V24 Path #3: git-native dead-end rollback. Default-on whenever builtins /
 * dead-end breaker are on (Path C); opt out via `deadEndRollback: false`.
 */
function resolveDeadEndRollbackCheckpoint(
  options: Pick<
    AgentToolLoopOptions,
    "deadEndRollback" | "deadEndCircuitBreaker" | "includeBuiltins"
  >,
): DeadEndRollbackCheckpoint | null {
  const raw = options.deadEndRollback;
  const breakerOn =
    options.deadEndCircuitBreaker !== false &&
    options.includeBuiltins !== false;
  if (raw === false) return null;
  if (raw === undefined) {
    return breakerOn ? createDeadEndRollbackCheckpoint() : null;
  }
  if (raw === true) return createDeadEndRollbackCheckpoint();
  if (raw.enabled === false) return null;
  return createDeadEndRollbackCheckpoint({
    enabled: true,
    ...(raw.breakerTriggerThreshold !== undefined
      ? { breakerTriggerThreshold: raw.breakerTriggerThreshold }
      : {}),
    ...(raw.editFailCycleThreshold !== undefined
      ? { editFailCycleThreshold: raw.editFailCycleThreshold }
      : {}),
  });
}

/**
 * V28 Track B: clean-context architectural diagnosis after dead-end rollback.
 * Default-on whenever dead-end rollback is armed; opt out via
 * `cleanContextRollbackDiagnosis: false`.
 */
function resolveCleanContextRollbackDiagnosis(
  options: Pick<AgentToolLoopOptions, "cleanContextRollbackDiagnosis">,
  deadEndRollbackArmed: boolean,
): {
  enabled: boolean;
  timeoutMs?: number;
  diagnose?: CleanContextDiagnosisDeps["diagnose"];
} {
  if (!deadEndRollbackArmed) return { enabled: false };
  const raw = options.cleanContextRollbackDiagnosis;
  if (raw === false) return { enabled: false };
  if (raw === undefined || raw === true) return { enabled: true };
  if (raw.enabled === false) return { enabled: false };
  return {
    enabled: true,
    ...(raw.timeoutMs !== undefined ? { timeoutMs: raw.timeoutMs } : {}),
    ...(raw.diagnose ? { diagnose: raw.diagnose } : {}),
  };
}

/**
 * X7-A: Clean-Context Mid-Run Root-Cause Critic. Default-on for builtin
 * coding runs; opt out via `cleanContextMidRunCritic: false`.
 */
function resolveCleanContextMidRunCriticOption(
  options: Pick<
    AgentToolLoopOptions,
    "cleanContextMidRunCritic" | "includeBuiltins"
  >,
): {
  enabled: boolean;
  timeoutMs?: number;
  turnFloor?: number;
  oscillationThreshold?: number;
  breakerThreshold?: number;
  critic?: CleanContextMidRunCriticDeps["critic"];
} {
  const raw = options.cleanContextMidRunCritic;
  const defaultOn = options.includeBuiltins !== false;
  if (raw === false) return { enabled: false };
  if (raw === undefined) return { enabled: defaultOn };
  if (raw === true) return { enabled: true };
  if (raw.enabled === false) return { enabled: false };
  return {
    enabled: true,
    ...(raw.timeoutMs !== undefined ? { timeoutMs: raw.timeoutMs } : {}),
    ...(raw.turnFloor !== undefined ? { turnFloor: raw.turnFloor } : {}),
    ...(raw.oscillationThreshold !== undefined
      ? { oscillationThreshold: raw.oscillationThreshold }
      : {}),
    ...(raw.breakerThreshold !== undefined
      ? { breakerThreshold: raw.breakerThreshold }
      : {}),
    ...(raw.critic ? { critic: raw.critic } : {}),
  };
}

/** V20: bash that exercises HTTP/SSE/shutdown after a source edit. */
function looksLikeBehavioralRuntimeProbe(command: string): boolean {
  const c = command.toLowerCase();
  if (/\bnode\s+--check\b/.test(c)) return false;
  return (
    /\b(curl|wget)\b/.test(c) ||
    /\bfetch\s*\(/.test(c) ||
    /\babortcontroller\b/.test(c) ||
    /\b(text\/event-stream|event-stream|\/api\/events|\/events)\b/.test(c) ||
    /\b(sigterm|graceful|drain|keepalive)\b/.test(c) ||
    /\b(http:\/\/|127\.0\.0\.1|localhost)\b/.test(c) ||
    (/\bnode\b/.test(c) &&
      /\.(mjs|cjs|js)\b/.test(c) &&
      /\b(health|sse|drain|events|shutdown|sigterm)\b/.test(c))
  );
}

const DEFAULT_MAX_TURNS = 24;
const DEFAULT_MAX_WALL_MS = 180_000;
const DEFAULT_MAX_TOOL_CALLS = 64;
const DEFAULT_SYSTEM_PROMPT = DEFAULT_CODING_SYSTEM_PROMPT;

/**
 * V12-2 live defaults for the prefix-preserving watermark micro-compactor.
 * Earlier 60k/35k watermarks started too late on large-repo discovery
 * (tenant-isolation-leak hit 279k). 32k/18k keeps long 40-file sessions
 * lean (<160k total) while preserving a high KV-cache hit rate.
 */
const DEFAULT_LIVE_CONTEXT_COMPACTOR: ContextCompactorConfig = {
  highWatermarkTokens: 32_000,
  lowWatermarkTokens: 18_000,
  keepRecentTurns: 4,
  maxToolResultChars: 1_200,
};

function nowIso(): string {
  return new Date().toISOString();
}

function newEventId(runId: string, seq: number): string {
  return `evt_${runId}_${seq}`;
}

/** Runtime source / config paths that count toward multi-file escalation. */
const ROUTE_SIGNAL_SOURCE_PATH_RE =
  /\.(?:[cm]?[jt]sx?|mjs|cjs|py|go|rs|java|json|toml|ya?ml)$/iu;

function isRouteSignalSourcePath(path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed) return false;
  // Ignore obvious test fixtures / lockfiles.
  if (/(?:^|\/)(?:node_modules|dist|build|coverage)\//i.test(trimmed)) {
    return false;
  }
  return ROUTE_SIGNAL_SOURCE_PATH_RE.test(trimmed);
}

function syncRouteSignals(
  signals: AgentToolLoopRouteSignals | undefined,
  patch: {
    deadEndBreakerTriggers?: number;
    specVerifierCatch?: boolean;
    diffVerifierFailures?: number;
    touchedPaths?: readonly string[];
    errorsOrRetries?: number;
  },
): void {
  if (!signals) return;
  if (typeof patch.deadEndBreakerTriggers === "number") {
    signals.deadEndBreakerTriggers = Math.max(
      signals.deadEndBreakerTriggers,
      Math.floor(patch.deadEndBreakerTriggers),
    );
  }
  if (patch.specVerifierCatch === true) {
    signals.specVerifierCatch = true;
  }
  if (typeof patch.diffVerifierFailures === "number") {
    signals.diffVerifierFailures = Math.max(
      signals.diffVerifierFailures,
      Math.floor(patch.diffVerifierFailures),
    );
  }
  if (typeof patch.errorsOrRetries === "number") {
    signals.errorsOrRetries = Math.max(
      signals.errorsOrRetries,
      Math.floor(patch.errorsOrRetries),
    );
  }
  if (patch.touchedPaths) {
    for (const path of patch.touchedPaths) {
      if (isRouteSignalSourcePath(path)) {
        signals.touchedSourceFiles.add(path);
      }
    }
  }
}

function isDurabilityArmed(runtime: DurabilityRuntime): boolean {
  return (
    runtime.hooks.checkpoint.enabled ||
    runtime.hooks.stuckLoop.enabled ||
    runtime.hooks.subprocessWatchdog.enabled ||
    runtime.hooks.commandSandbox.enabled ||
    runtime.hooks.gitSnapshot.enabled
  );
}

/**
 * Resolve V10-4 / V11-1 / V12-2 watermark micro-compactor config.
 * V12-2: enabled by default with 32k/18k watermarks + 1200-char tool
 * stubs so long discovery sessions stay under ~160k tokens while
 * preserving KV-cache prefix. Pass `contextCompactor: false` to disable.
 */
function resolveContextCompactorOption(
  raw: AgentToolLoopOptions["contextCompactor"],
): { enabled: boolean; config: ContextCompactorConfig } {
  if (raw === false) {
    return { enabled: false, config: {} };
  }
  if (raw === undefined || raw === true) {
    return {
      enabled: true,
      config: { ...DEFAULT_LIVE_CONTEXT_COMPACTOR },
    };
  }
  return {
    enabled: raw.enabled !== false,
    config: {
      ...DEFAULT_LIVE_CONTEXT_COMPACTOR,
      ...(raw.contextWindowTokens !== undefined
        ? { contextWindowTokens: raw.contextWindowTokens }
        : {}),
      ...(raw.highWatermarkRatio !== undefined
        ? { highWatermarkRatio: raw.highWatermarkRatio }
        : {}),
      ...(raw.lowWatermarkRatio !== undefined
        ? { lowWatermarkRatio: raw.lowWatermarkRatio }
        : {}),
      ...(raw.highWatermarkTokens !== undefined
        ? { highWatermarkTokens: raw.highWatermarkTokens }
        : {}),
      ...(raw.lowWatermarkTokens !== undefined
        ? { lowWatermarkTokens: raw.lowWatermarkTokens }
        : {}),
      ...(raw.keepRecentTurns !== undefined
        ? { keepRecentTurns: raw.keepRecentTurns }
        : {}),
      ...(raw.maxToolResultChars !== undefined
        ? { maxToolResultChars: raw.maxToolResultChars }
        : {}),
    },
  };
}

function applyMicroCompactorToMessages(
  messages: AgentLoopMessage[],
  option: { enabled: boolean; config: ContextCompactorConfig },
): {
  messages: AgentLoopMessage[];
  compacted: boolean;
  reason: string;
  tokensBefore: number;
  tokensAfter: number;
} {
  const result = maybeCompactContextMessages({
    messages: messages as CompactorMessage[],
    enabled: option.enabled,
    config: option.config,
  });
  return {
    messages: result.messages as AgentLoopMessage[],
    compacted: result.compacted,
    reason: result.compacted
      ? `V10-4 micro-compactor strategy=${result.strategy} stubs=${result.stubsCreated} prefix=${result.prefixPreservedCount}`
      : `V10-4 micro-compactor idle (${result.tokensBefore} tokens)`,
    tokensBefore: result.tokensBefore,
    tokensAfter: result.tokensAfter,
  };
}

/**
 * Resolve V27 long-horizon stale tool-output compaction.
 * Enabled by default; pass `contextCompaction: false` to disable.
 */
function resolveLongHorizonCompactionOption(
  raw: AgentToolLoopOptions["contextCompaction"],
): ResolvedLongHorizonCompactionConfig {
  return resolveLongHorizonCompactionConfig(raw);
}

function applyLongHorizonCompactionToMessages(
  messages: AgentLoopMessage[],
  config: ResolvedLongHorizonCompactionConfig,
): {
  messages: AgentLoopMessage[];
  compacted: boolean;
  reason: string;
  compactedToolOutputs: number;
  compactedCharsSaved: number;
  tokensBefore: number;
  tokensAfter: number;
} {
  const partial: LongHorizonCompactionConfig = {
    enabled: config.enabled,
    tokenThreshold: config.tokenThreshold,
    turnThreshold: config.turnThreshold,
    keepRecentTurns: config.keepRecentTurns,
    minCharsToCompact: config.minCharsToCompact,
  };
  const result = maybeCompactLongHorizonContext({
    messages,
    enabled: config.enabled,
    config: partial,
  });
  return {
    messages: result.messages,
    compacted: result.compacted,
    reason: result.reason,
    compactedToolOutputs: result.compactedToolOutputs,
    compactedCharsSaved: result.compactedCharsSaved,
    tokensBefore: result.tokensBefore,
    tokensAfter: result.tokensAfter,
  };
}

export class AgentToolLoopEngine {
  async run(options: AgentToolLoopOptions): Promise<AgentToolLoopResult> {
    const startedAt = nowIso();
    const startedMs = Date.now();
    const trajectory = new TrajectoryRecorder(options.onEvent);
    const maxTurns = options.budget?.maxTurns ?? DEFAULT_MAX_TURNS;
    const maxWallClockMs = options.budget?.maxWallClockMs ?? DEFAULT_MAX_WALL_MS;
    const maxTokens = options.budget?.maxTokens;
    const maxToolCalls = options.budget?.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS;
    // X5-A: move apply-backups out of the target git tree before any edits.
    try {
      ensureExternalAgentScratch({
        workspaceRoot: options.workspaceRoot,
        ...(options.applyBackupsRoot
          ? { applyBackupsRoot: options.applyBackupsRoot }
          : {}),
      });
    } catch {
      // Best-effort — recoverable writes still require workspace/.projectos.
    }
    const projectOSRoot =
      options.projectOSRoot ?? join(options.workspaceRoot, ".projectos");
    const nodeId = options.nodeId ?? "agent_tool_loop";
    const permissionRules = options.permissionRules ?? [];
    const systemPrompt = options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;

    const hooks = resolveLoopHooks(options);
    const durabilityHooks = resolveDurabilityHooks(options);
    const durability = createDurabilityRuntime({
      options,
      hooks: durabilityHooks,
    });
    const durabilityMeta: AgentToolLoopDurabilityMeta = {};
    const tieringHook = resolveModelTieringHook(options);
    const tieringRuntime = tieringHook.enabled
      ? createModelTieringRuntime(tieringHook)
      : null;
    const promptCacheTracker = tieringRuntime?.promptCacheEnabled
      ? new PromptCacheTelemetryTracker()
      : null;
    const runBudgetGuard = tieringRuntime?.runBudget
      ? new RunBudgetGuard(tieringRuntime.runBudget)
      : null;
    /** X2-A: adoption counters shared with edit_file / bash via execCtx. */
    const x2Adoption: X2AdoptionCounters = createX2AdoptionCounters();
    const x2CacheBudget: X2PromptCacheBudgetRuntime | null =
      resolveX2PromptCacheBudget({
        promptCacheEnabled: Boolean(tieringRuntime?.promptCacheEnabled),
        ...(options.x2TaskBudget !== undefined
          ? { taskBudget: options.x2TaskBudget }
          : {}),
      });
    const x2TimeMachine: X2TimeMachineSteeringRuntime =
      resolveX2TimeMachineSteering({
        workspaceRoot: options.workspaceRoot,
        ...(options.turnCheckpoints !== undefined
          ? { turnCheckpoints: options.turnCheckpoints }
          : {}),
        ...(options.liveSteering !== undefined
          ? { liveSteering: options.liveSteering }
          : {}),
      });
    let preferLowerCost = false;
    let forceCompactOnce = false;
    let previousToolNames: string[] = [];
    let repoMapIncluded = false;

    const includeBuiltins = options.includeBuiltins !== false;
    const toolProfile = resolveAgentToolProfile(
      options.toolProfile ??
        (includeBuiltins ? DEFAULT_AGENT_TOOL_PROFILE : "full"),
    );
    const enableCodeIntel = options.enableCodeIntel === true;
    const goldenToolOptions = { enableCodeIntel };
    const codingDiscipline = resolveCodingDiscipline({
      includeBuiltins,
      ...(options.codingDiscipline !== undefined
        ? { codingDiscipline: options.codingDiscipline }
        : {}),
    });
    const disciplineState = createCodingDisciplineState();
    let pendingDisciplineHint: string | null = null;
    const postEditVerifier = resolvePostEditVerifier(options);
    const postEditState = createPostEditVerifierState();
    let pendingPostEditRepairHint: string | null = null;
    /** Path C V14-1: opt-in zero-diff premature-finish gate (max 1 nudge). */
    const zeroDiffFinishGate = resolveZeroDiffFinishGate(
      options.zeroDiffFinishGate,
    );
    const zeroDiffState = createZeroDiffFinishGateState();
    let pendingZeroDiffHint: string | null = null;
    /** Path C V15-1: finish/repair grace so budget never bypasses gate/repair. */
    const finishRepairGrace = createFinishRepairGraceState();
    /** V11-1 / V12-2: track workspace mutations beyond discipline editCount (bash/git/mtime). */
    let workspaceMutated = false;
    /** V12-2: baseline mtime/size fingerprint for non-git temp workspaces. */
    const workspaceBaseline = snapshotWorkspaceFiles(options.workspaceRoot);
    /** True once a deterministic postEditVerifier check has been recorded. */
    let postEditVerifierRan = false;
    /** V19/V20: track source edits vs last full verification pass. */
    let lastSourceEditTurn = 0;
    let lastVerificationPassTurn = 0;
    /** V20: last turn the agent ran an HTTP/SSE/shutdown behavioral probe. */
    let lastBehavioralProbeTurn = 0;
    /** V20: last DiffVerifier report flagged syntax-only (no behavioral tests). */
    let lastVerifierBehavioralIncomplete = false;
    /** V20: edited an HTTP/SSE server source since last behavioral probe. */
    let pendingHttpSseBehavioralCheck = false;
    let pendingFinalEditVerifyHint: string | null = null;
    let finalEditVerifyNudgeUsed = false;
    /** V21: SPEC/contract verifier runs at most once. */
    let specVerifierUsed = false;
    let pendingSpecRepairHint: string | null = null;
    const specVerifierMetrics: SpecVerifierMetrics = emptySpecVerifierMetrics();
    /** V21: circuit-breaker + behavioral nudge telemetry. */
    let deadEndBreakerTriggers = 0;
    let behavioralNudges = 0;
    /** V23: live routing signal bag (caller-owned; per-task isolation). */
    const routeSignals = options.routeSignals;
    /**
     * Last DiffVerifier `testsSkipped` observation — used by V23 mid-loop
     * SPEC rescue when the model keeps emitting tools (no clean stop).
     */
    let lastDiffTestsSkipped: boolean | undefined;
    /** Soft repair / tool-failure counter mirrored into routeSignals. */
    let errorsOrRetries = 0;
    /** V19: identical/no-op edit hard-block + repetitive bash pivot. */
    const deadEndBreaker = resolveDeadEndCircuitBreaker({
      includeBuiltins,
      ...(options.deadEndCircuitBreaker !== undefined
        ? { deadEndCircuitBreaker: options.deadEndCircuitBreaker }
        : {}),
    });
    /** V24 Path #3: git-native clean/green checkpoint + single-shot rollback. */
    const deadEndRollback = resolveDeadEndRollbackCheckpoint({
      includeBuiltins,
      ...(options.deadEndCircuitBreaker !== undefined
        ? { deadEndCircuitBreaker: options.deadEndCircuitBreaker }
        : {}),
      ...(options.deadEndRollback !== undefined
        ? { deadEndRollback: options.deadEndRollback }
        : {}),
    });
    let deadEndRollbacks = 0;
    let pendingDeadEndHint: string | null = null;
    /** V30 Track A: best-checkpoint + time-to-first-edit + pre-finish gates. */
    const completionGuard = resolveCompletionAndCheckpointGuard({
      includeBuiltins,
      ...(options.completionAndCheckpointGuard !== undefined
        ? {
            completionAndCheckpointGuard: options.completionAndCheckpointGuard,
          }
        : {}),
    });
    let pendingCompletionGuardHint: string | null = null;
    /** X4-A: actual-diff required-path gate (independent of harness in-memory counters). */
    const actualDiffPathGate = createActualDiffRequiredPathGateState();
    /** X9-A: pre-completion requirement coverage gate (paths + action-verb symbols). */
    const requirementCoverageGate = createRequirementCoverageGateState();
    let pendingRequirementCoverageHint: string | null = null;
    /** X10-A / X11-A: post-green stop guard (official verify + coverage latch). */
    const postGreenOpt = options.postGreenStopGuard;
    const postGreenEnabled =
      includeBuiltins &&
      postGreenOpt !== false &&
      !(
        typeof postGreenOpt === "object" &&
        postGreenOpt.enabled === false
      );
    const postGreenAutoRestore =
      typeof postGreenOpt === "object" && postGreenOpt.autoRestore === true;
    const postGreenMaxWarnings =
      typeof postGreenOpt === "object" &&
      typeof postGreenOpt.maxWarnings === "number"
        ? postGreenOpt.maxWarnings
        : undefined;
    const postGreenGuard = createPostGreenStopGuardState({
      autoRestore: postGreenAutoRestore,
    });
    let pendingPostGreenHint: string | null = null;
    /** X14: last-green snapshot recovery (independent of coverage latch). */
    const lastGreenRecovery = createLastGreenRecoveryState({
      // Default-on for builtin coding runs; mirrors post-green restore opt-in
      // when callers explicitly configure postGreenStopGuard.autoRestore, and
      // stays on otherwise so timeout/abort/max_turns can still recover.
      autoRestore:
        postGreenOpt === false
          ? false
          : typeof postGreenOpt === "object" &&
              postGreenOpt.autoRestore === false
            ? false
            : true,
    });
    let pendingPostGreenAdhocHint: string | null = null;
    /** X14: mid-loop coverage-gap nudge (capped 2; separate from end-of-run). */
    const midLoopCoverageNudge = createMidLoopCoverageNudgeState();
    let pendingMidLoopCoverageHint: string | null = null;
    /** X14: TS2307 / TS2552 missing-types pivot. */
    const missingTypesPivot = createMissingTypesPivotState();
    let pendingMissingTypesHint: string | null = null;
    /** X14.1: cross-file single-file tunnel-vision anti-thrash pivot. */
    const crossFileTunnelPivot = createCrossFileTunnelPivotState();
    let pendingCrossFileTunnelHint: string | null = null;
    const defaultCaptureLastGreen: PostGreenCaptureSnapshotFn = ({
      workspaceRoot,
      label,
    }) => {
      try {
        const snap = captureGitSnapshot(workspaceRoot, {
          id: `pg-${label.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 40)}-${Date.now().toString(36)}`,
          message: `post-green ${label}`,
        });
        return { id: snap.id, backend: "git-snapshot" };
      } catch {
        return null;
      }
    };
    const defaultRestoreLastGreen: PostGreenRestoreSnapshotFn = ({
      workspaceRoot,
      snapshot,
    }) => {
      try {
        rollbackToSnapshot(workspaceRoot, snapshot.id);
        return true;
      } catch {
        return false;
      }
    };
    const captureLastGreen: PostGreenCaptureSnapshotFn =
      typeof postGreenOpt === "object" && postGreenOpt.captureSnapshot
        ? postGreenOpt.captureSnapshot
        : defaultCaptureLastGreen;
    const restoreLastGreen: PostGreenRestoreSnapshotFn =
      typeof postGreenOpt === "object" && postGreenOpt.restoreSnapshot
        ? postGreenOpt.restoreSnapshot
        : defaultRestoreLastGreen;
    /** X11-A: domain prompt pruning (classify once; freeze prefix). */
    const promptDomainOpt = options.promptDomainPruning;
    const promptDomainPruningEnabled =
      includeBuiltins &&
      promptDomainOpt !== false &&
      !(
        typeof promptDomainOpt === "object" &&
        promptDomainOpt.enabled === false
      );
    // Default-on only augments the DEFAULT coding system prompt. Explicit
    // `promptDomainPruning: true | {…}` also augments caller-provided prompts.
    // Frozen-prefix unit tests that pass a custom systemPrompt stay untouched
    // unless they opt in.
    const promptDomainExplicitlyRequested =
      promptDomainOpt === true ||
      (typeof promptDomainOpt === "object" &&
        promptDomainOpt.enabled !== false);
    const shouldApplyDomainGuidance =
      promptDomainPruningEnabled &&
      (promptDomainExplicitlyRequested || options.systemPrompt === undefined);
    const forcedPromptDomain: TaskPromptDomain | undefined =
      typeof promptDomainOpt === "object" && promptDomainOpt.domain
        ? promptDomainOpt.domain
        : undefined;
    let promptDomain: TaskPromptDomain | undefined;
    let prunedPromptCharsSaved = 0;
    /** X11-A: import/symbol diagnostic → dependency signature hint hook. */
    const onImportOrSymbolDiagnostic = options.onImportOrSymbolDiagnostic;
    let pendingImportSymbolHint: string | null = null;
    let importSymbolDiagnosticHints = 0;
    /** X10-A: parallel read-only batch telemetry (no prompt-prefix bloat). */
    const parallelReadTelemetry = createParallelReadTelemetry();
    /** X9-A: dead-end assertion-diff Hypothesis Pivot (max 2×/run). */
    const hypothesisPivotState = createHypothesisPivotState();
    let pendingHypothesisPivotHint: string | null = null;
    /** X4-A: mid-run clean-context diagnostic pivot (max 2×/run). */
    const midRunPivotState = createMidRunDiagnosticPivotState();
    let pendingMidRunPivotHint: string | null = null;
    /** X6-A: A→B→A oscillation + tunnel-vision breaker. */
    const editOscillationEnabled = resolveEditOscillationBreakerOption({
      includeBuiltins,
      ...(options.editOscillationBreaker !== undefined
        ? { editOscillationBreaker: options.editOscillationBreaker }
        : {}),
    });
    const editOscillationState = editOscillationEnabled
      ? createEditOscillationState()
      : null;
    let pendingOscillationHint: string | null = null;
    /** X6-A / X5-D: adaptive late-turn compaction. */
    const adaptivePressureOpt = resolveAdaptiveTurnPressureOption({
      includeBuiltins,
      ...(options.adaptiveTurnPressure !== undefined
        ? { adaptiveTurnPressure: options.adaptiveTurnPressure }
        : {}),
    });
    const adaptivePressureTelemetry = createAdaptivePressureLoopTelemetry();
    /** X6-A / X5-C: lazy capability bridge (experience / SymbolGraph / runtime). */
    const capabilityBridgeOpt = resolveCapabilityBridgeOption({
      includeBuiltins,
      ...(options.capabilityBridge !== undefined
        ? { capabilityBridge: options.capabilityBridge }
        : {}),
    });
    const capabilityRuntime: LazyCapabilityBridgeRuntime | null =
      capabilityBridgeOpt.enabled
        ? createLazyCapabilityBridgeRuntime({
            workspaceRoot: options.workspaceRoot,
            ...(capabilityBridgeOpt.bridgeOptions
              ? { bridgeOptions: capabilityBridgeOpt.bridgeOptions }
              : {}),
          })
        : null;
    let runtimeVerifyRepairUsed = false;
    let pendingRuntimeVerifyHint: string | null = null;
    /** X7-A: Clean-Context Mid-Run Root-Cause Critic (≤1×/run). */
    const cleanContextCriticOpt = resolveCleanContextMidRunCriticOption({
      includeBuiltins,
      ...(options.cleanContextMidRunCritic !== undefined
        ? { cleanContextMidRunCritic: options.cleanContextMidRunCritic }
        : {}),
    });
    const cleanContextCriticState = createCleanContextMidRunCriticState();
    let pendingCleanContextCriticHint: string | null = null;
    /** X8-A: hang-kill → non-mutating probe spin → critic escalation. */
    const hangToCriticState = createHangToCriticState();
    /** X2-A: drained live-steering directives for the next model turn. */
    let pendingSteeringHint: string | null = null;
    /** V28 Track B: clean-context diagnosis after dead-end rollback. */
    const rollbackDiagnosis = resolveCleanContextRollbackDiagnosis(
      options,
      deadEndRollback !== null,
    );
    let rollbackDiagnosisUsed = false;
    const builtinTools = includeBuiltins
      ? options.mcpBridge
        ? await createBuiltinToolsWithMcp(
            options.mcpBridge,
            toolProfile,
            goldenToolOptions,
          )
        : createToolsForProfile(toolProfile, goldenToolOptions)
      : [];

    const hookTools: AgentToolDefinition[] = [];
    let planningMachine: ReturnType<typeof createPlanningHook>["machine"] | null =
      null;
    if (hooks.planning.enabled) {
      const planning = createPlanningHook({
        config: hooks.planning,
        emit: (event) => trajectory.emit(event),
      });
      planningMachine = planning.machine;
      hookTools.push(...planning.tools);
    }
    if (hooks.codeGraphTools.enabled) {
      hookTools.push(...createCodeGraphHookTools(hooks.codeGraphTools));
    }

    const delegationConfig = resolveDelegationConfig(options.delegation);
    if (delegationConfig.enabled && delegationConfig.depth < delegationConfig.maxDepth) {
      const runChild =
        delegationConfig.runChild ??
        ((childOptions: AgentToolLoopOptions) => this.run(childOptions));
      const coordinator = new SubagentWorktreeCoordinator({
        parent: {
          workspaceRoot: options.workspaceRoot,
          projectId: options.projectId,
          runId: options.runId,
          model: options.model,
          policy: options.policy,
          budget: options.budget,
          ...(options.nodeId ? { nodeId: options.nodeId } : {}),
          ...(options.projectOSRoot ? { projectOSRoot: options.projectOSRoot } : {}),
          ...(options.permissionRules
            ? { permissionRules: options.permissionRules }
            : {}),
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.systemPrompt ? { systemPrompt: options.systemPrompt } : {}),
          ...(options.sandboxApprovalResolved !== undefined
            ? { sandboxApprovalResolved: options.sandboxApprovalResolved }
            : {}),
          ...(options.policyAskResolved !== undefined
            ? { policyAskResolved: options.policyAskResolved }
            : {}),
          toolProfile,
        },
        config: {
          ...delegationConfig,
          ...(options.delegation &&
          typeof options.delegation === "object" &&
          options.delegation.resolveChildModel
            ? { resolveChildModel: options.delegation.resolveChildModel }
            : {}),
        },
        runChild,
        onEvent: (event) => trajectory.emit(event),
      });
      hookTools.push(...createDelegationTools(coordinator));
    }

    const exploreEnabled = resolveEnableExploreSubagent(
      options.enableExploreSubagent,
    );
    const exploreUsageSink: ExploreSubagentUsage[] = [];
    if (exploreEnabled) {
      hookTools.push(
        createExploreCodebaseTool({
          workspaceRoot: options.workspaceRoot,
          projectId: options.projectId,
          runId: options.runId,
          model: options.model,
          policy: options.policy,
          runChild: (childOptions) => this.run(childOptions),
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.resolveExploreModel
            ? { resolveChildModel: options.resolveExploreModel }
            : {}),
          usageSink: exploreUsageSink,
        }),
      );
    }

    const tools = mergeToolDefinitions(
      mergeToolDefinitions(builtinTools, hookTools),
      options.tools ?? [],
    );
    const registry = new AgentToolRegistry();
    registry.registerAll(tools);

    // X4-A: resolve protected paths once from prompt + optional config.
    const protectedPaths = resolveProtectedPaths({
      userPrompt: options.userPrompt,
      ...(options.protectedPaths ? { protectedPaths: options.protectedPaths } : {}),
    });

    const execCtx: AgentToolExecutionContext = {
      workspaceRoot: options.workspaceRoot,
      projectId: options.projectId,
      runId: options.runId,
      nodeId,
      projectOSRoot,
      policy: options.policy,
      permissionRules,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.sandboxApprovalResolved !== undefined
        ? { sandboxApprovalResolved: options.sandboxApprovalResolved }
        : {}),
      ...(options.policyAskResolved !== undefined
        ? { policyAskResolved: options.policyAskResolved }
        : {}),
      ...(options.auditDirectory
        ? { auditDirectory: options.auditDirectory }
        : {}),
      ...(options.lspDiagnostics
        ? { lspDiagnostics: options.lspDiagnostics }
        : {}),
      ...(options.typescriptBridge
        ? { typescriptBridge: options.typescriptBridge }
        : {}),
      ...(options.mcpBridge ? { mcpBridge: options.mcpBridge } : {}),
      ...(options.codeGraph ? { codeGraph: options.codeGraph } : {}),
      ...(options.extraReadOnlyBinDirs &&
      options.extraReadOnlyBinDirs.length > 0
        ? { extraReadOnlyBinDirs: options.extraReadOnlyBinDirs }
        : {}),
      ...(protectedPaths.length > 0 ? { protectedPaths } : {}),
      x2Adoption,
    };

    if (
      durability.commandSandbox ||
      durability.hooks.subprocessWatchdog.enabled
    ) {
      execCtx.durability = {
        ...(durability.commandSandbox
          ? { commandSandbox: durability.commandSandbox }
          : {}),
        ...(durability.hooks.subprocessWatchdog.enabled
          ? { subprocessWatchdog: durability.hooks.subprocessWatchdog }
          : {}),
        onCommandSandboxDecision: (input) => {
          durabilityMeta.lastCommandSandboxDecision = input.decision;
          trajectory.emit({
            kind: "command_sandbox",
            decision: input.decision,
            blocked: input.blocked,
            command: input.command,
            timestamp: nowIso(),
          });
        },
      };
    }

    // V17 / X2-A: build the system prefix once. Explore hint + repo-map +
    // repo-bootstrap must all fold into the same frozen string — never mutate
    // mid-run (KV-cache / prompt-cache prefix stability).
    let effectiveSystemPrompt = exploreEnabled
      ? appendExplorePromptHint(systemPrompt)
      : systemPrompt;
    const continuingSession = Boolean(
      options.sessionMessages && options.sessionMessages.length > 0,
    );
    if (
      !continuingSession &&
      hooks.repoMap.enabled &&
      hooks.repoMap.injectOnFirstTurn !== false
    ) {
      const repoMap = buildInjectedRepoMap({
        workspaceRoot: options.workspaceRoot,
        config: hooks.repoMap,
        allowedReadPaths: options.policy.allowedReadPaths,
      });
      effectiveSystemPrompt = appendRepoMapToSystemPrompt(
        effectiveSystemPrompt,
        repoMap,
      );
      repoMapIncluded = true;
      trajectory.emit({
        kind: "repo_map",
        estimatedTokens: repoMap.estimatedTokens,
        truncated: repoMap.truncated,
        fileCount: repoMap.fileCount,
        directoryCount: repoMap.directoryCount,
        timestamp: nowIso(),
      });
    }

    // X2-A Turn-1: discover AGENTS.md / package scripts / Makefile / CI
    // commands (≤600 tokens) and fold into the same frozen prefix.
    const repoBootstrapHook = resolveRepoBootstrapHook(
      options.repoBootstrap,
      includeBuiltins,
    );
    if (!continuingSession && repoBootstrapHook.enabled) {
      try {
        const injection = buildRepoBootstrapInjection(
          options.workspaceRoot,
          repoBootstrapHook.maxTokens,
        );
        effectiveSystemPrompt = appendRepoBootstrapToSystemPrompt(
          effectiveSystemPrompt,
          injection.block,
        );
        x2Adoption.repoBootstrapInjected = true;
        x2Adoption.repoBootstrapTokens = injection.estimatedTokens;
      } catch {
        // Bootstrap is best-effort; never block the loop on discovery errors.
      }
    }

    // X11-A: classify task domain ONCE and prune static guidance into the
    // same frozen system prefix (never re-classify mid-run).
    if (!continuingSession && shouldApplyDomainGuidance) {
      try {
        const pruned = prunePromptForTaskDomain({
          workspaceRoot: options.workspaceRoot,
          userPrompt: options.userPrompt,
          systemPrompt: effectiveSystemPrompt,
          ...(forcedPromptDomain ? { domain: forcedPromptDomain } : {}),
        });
        effectiveSystemPrompt = pruned.systemPrompt;
        promptDomain = pruned.domain;
        prunedPromptCharsSaved = pruned.prunedPromptCharsSaved;
      } catch {
        // Pruning is best-effort; never block the loop.
      }
    }

    const compactionHook = hooks.compaction.enabled
      ? createCompactionHook(hooks.compaction)
      : null;
    let compactionState: CompactionSessionState | null = compactionHook
      ? compactionHook.initialState(options.userPrompt)
      : null;
    const microCompactor = resolveContextCompactorOption(
      options.contextCompactor,
    );
    const longHorizonCompaction = resolveLongHorizonCompactionOption(
      options.contextCompaction,
    );
    let compactedToolOutputsTotal = 0;
    let compactedCharsSavedTotal = 0;

    let messages: AgentLoopMessage[];
    const priorSession = options.sessionMessages;
    if (priorSession && priorSession.length > 0) {
      // Multi-turn continuity: reuse prior transcript and append the follow-up.
      messages = priorSession.map((message) => ({ ...message }));
      const hasSystem = messages.some((message) => message.role === "system");
      if (!hasSystem) {
        messages.unshift({ role: "system", content: effectiveSystemPrompt });
      } else if (hooks.repoMap.enabled && hooks.repoMap.injectOnFirstTurn !== false) {
        // Keep the prior system message byte-stable for prompt-cache; repo map
        // was already injected on the first prompt of the session.
      }
      const last = messages[messages.length - 1];
      const alreadyHasPrompt =
        last?.role === "user" && last.content === options.userPrompt;
      if (!alreadyHasPrompt) {
        messages.push({ role: "user", content: options.userPrompt });
      }
    } else {
      messages = [
        { role: "system", content: effectiveSystemPrompt },
        { role: "user", content: options.userPrompt },
      ];
    }

    // Resume: rehydrate prior turns without re-running completed side effects.
    const hydration = tryHydrateFromCheckpoint(durability, options);
    if (hydration) {
      messages = hydration.messages;
      trajectory.seedUsage(hydration.tokenUsage);
      durabilityMeta.resumedFromStep = hydration.resumeAfterStep;
      durabilityMeta.checkpointLastStep = hydration.resumeAfterStep;
      if (hydration.taskPlan && planningMachine) {
        // Planning machine starts empty; resume keeps plan in checkpoint meta
        // for subsequent checkpoints. Full plan machine rehydrate is best-effort.
      }
      trajectory.emit({
        kind: "checkpoint",
        step: hydration.resumeAfterStep,
        turn: 0,
        timestamp: nowIso(),
        completedSideEffectIds: [...hydration.completedSideEffectIds],
        resumed: true,
      });
    }

    if (
      durability.gitSnapshotGuard &&
      durability.hooks.gitSnapshot.captureOnStart
    ) {
      const snapshot = durability.gitSnapshotGuard.capture();
      if (snapshot) {
        durabilityMeta.gitSnapshot = snapshot;
        trajectory.emit({
          kind: "git_snapshot",
          action: "captured",
          timestamp: nowIso(),
          snapshotId: snapshot.id,
          commitSha: snapshot.commitSha,
        });
      } else {
        trajectory.emit({
          kind: "git_snapshot",
          action: "skipped",
          timestamp: nowIso(),
          detail: "workspace is not a git repository",
        });
      }
    }

    // Freeze tool definitions once. When prompt-cache discipline is on, sort
    // by name so the cached prefix stays byte-stable across turns.
    // X11-A: apply domain-scoped tool-guidance appendices before freeze.
    let rawModelTools = registry.toModelTools();
    if (shouldApplyDomainGuidance && promptDomain) {
      try {
        const prunedTools = pruneToolGuidanceAppendices(
          rawModelTools,
          promptDomain,
        );
        rawModelTools = prunedTools.tools;
        prunedPromptCharsSaved += prunedTools.charsSaved;
      } catch {
        // best-effort
      }
    }
    const modelTools = tieringRuntime?.promptCacheEnabled
      ? canonicalizeTools(rawModelTools)
      : rawModelTools;
    const prefixSnapshot = tieringRuntime?.promptCacheEnabled
      ? buildCacheablePrefix({
          systemPrompt: effectiveSystemPrompt,
          tools: modelTools,
          repoMapIncluded,
        })
      : null;

    const resolveTierModel =
      typeof options.modelTiering === "object"
        ? options.modelTiering.resolveModel
        : undefined;

    let activeModel: AgentToolLoopModel = options.model;
    let routedModel: ReturnType<typeof createRoutedAgentToolLoopModel> | null =
      null;
    if (tieringRuntime) {
      routedModel = createRoutedAgentToolLoopModel({
        router: tieringRuntime.router,
        primary: options.model,
        preferLowerCost: () => preferLowerCost,
        resolvePhase: (request) => request.phase ?? "coder",
        ...(resolveTierModel
          ? {
              resolveModel: async ({ selection }) =>
                resolveTierModel({
                  modelId: selection.modelId,
                  phase: selection.phase,
                  effort: selection.effort,
                }),
            }
          : {}),
      });
      activeModel = routedModel;
    }

    let finalOutput = "";
    let eventSeq = 0;
    let stopReason = "completed";
    let status: AgentToolLoopResult["status"] = "completed";
    let error: string | undefined;
    let pendingStuckHint: string | null = null;
    let startTurn = 1;

    const emitRunEvent = (partial: Omit<AgentRunEvent, "eventId" | "runId" | "timestamp"> & {
      type: AgentRunEvent["type"];
    }): void => {
      eventSeq += 1;
      const event = {
        ...partial,
        eventId: newEventId(options.runId, eventSeq),
        runId: options.runId,
        timestamp: nowIso(),
        runSequence: eventSeq,
      } as AgentRunEvent;
      trajectory.emit({ kind: "run_event", event });
    };

    emitRunEvent({
      type: "run_started",
      payload: {
        engine: "agent-tool-loop",
        maxTurns,
        ...(hydration
          ? { resumedFromStep: hydration.resumeAfterStep }
          : {}),
      },
    });

    try {
      for (let turn = startTurn; turn <= maxTurns; turn += 1) {
        if (options.signal?.aborted) {
          status = "aborted";
          stopReason = "aborted";
          trajectory.emit({
            kind: "budget",
            reason: "aborted",
            detail: "AbortSignal aborted before turn",
            timestamp: nowIso(),
          });
          break;
        }
        // X14: refresh remaining wall-clock on the shared exec context so
        // bash / run_shell can cap each command timeout.
        execCtx.remainingBudgetMs = Math.max(
          0,
          maxWallClockMs - (Date.now() - startedMs),
        );
        if (Date.now() - startedMs >= maxWallClockMs) {
          status = "budget_exhausted";
          stopReason = "wall_clock";
          trajectory.emit({
            kind: "budget",
            reason: "wall_clock",
            detail: `Exceeded ${maxWallClockMs}ms wall-clock budget`,
            timestamp: nowIso(),
          });
          break;
        }
        if (maxTokens !== undefined) {
          // V15-1: auto-arm finish/repair grace before killing the loop so a
          // zero-diff nudge / DiffVerifier repair is never silently skipped.
          const autoArm = shouldAutoArmFinishRepairGrace({
            zeroDiffFinishGate,
            zeroDiffNudgesRemaining:
              zeroDiffState.nudgesTriggered < ZERO_DIFF_NUDGE_LIMIT,
            workspaceMutated:
              workspaceMutated ||
              disciplineState.editCount > 0 ||
              trajectory.fileDiffs.length > 0,
            postEditVerifierEnabled: postEditVerifier.enabled,
            postEditRepairsRemaining:
              postEditState.repairRoundsUsed < postEditVerifier.maxRepairRounds,
            postEditVerifierRan,
          });
          if (autoArm.arm && autoArm.reason) {
            armFinishRepairGrace(finishRepairGrace, autoArm.reason);
          }

          const budgetDecision = evaluateTokenBudgetExhaustion({
            usage: trajectory.usageForBudget(),
            maxTokens,
            grace: finishRepairGrace,
          });
          if (budgetDecision.exhausted) {
            status = "budget_exhausted";
            stopReason = "budget_exceeded";
            trajectory.emit({
              kind: "budget",
              reason: "token_budget",
              detail:
                `Exceeded effective token budget ` +
                `(${budgetDecision.effectiveTokens}/${budgetDecision.effectiveCeiling}` +
                `; raw=${trajectory.totalTokens()}, maxTokens=${maxTokens})`,
              timestamp: nowIso(),
            });
            break;
          }
          if (budgetDecision.consumedGraceTurn) {
            trajectory.emit({
              kind: "budget",
              reason: "token_budget",
              detail:
                `Finish/repair grace turn consumed ` +
                `(${finishRepairGrace.reason ?? "grace"}; ` +
                `effective=${budgetDecision.effectiveTokens}/` +
                `${budgetDecision.effectiveCeiling}; ` +
                `graceTurnsLeft=${finishRepairGrace.turnsRemaining})`,
              timestamp: nowIso(),
            });
          }
        }
        if (trajectory.toolCallCount() >= maxToolCalls) {
          status = "budget_exhausted";
          stopReason = "max_tool_calls";
          trajectory.emit({
            kind: "budget",
            reason: "max_turns",
            detail: `Exceeded ${maxToolCalls} tool-call budget`,
            timestamp: nowIso(),
          });
          break;
        }

        if (pendingStuckHint) {
          // V17: trailing user message only — mid-run `role: "system"` breaks
          // prompt-cache prefix stability (system+tools must stay byte-identical).
          messages.push({ role: "user", content: pendingStuckHint });
          pendingStuckHint = null;
        }

        if (pendingDeadEndHint) {
          messages.push({ role: "user", content: pendingDeadEndHint });
          pendingDeadEndHint = null;
        }

        if (pendingFinalEditVerifyHint) {
          messages.push({ role: "user", content: pendingFinalEditVerifyHint });
          pendingFinalEditVerifyHint = null;
        }

        if (pendingSpecRepairHint) {
          messages.push({ role: "user", content: pendingSpecRepairHint });
          pendingSpecRepairHint = null;
        }

        // V6-3: explore-to-edit budget nudge (trailing message; not cache prefix).
        if (
          shouldInjectExploreToEditNudge({
            enabled: codingDiscipline.exploreToEditNudge,
            state: disciplineState,
            turnsCompleted: turn - 1,
            maxTurns,
          })
        ) {
          const nudge = nudgeMessageFor("explore_to_edit");
          messages.push({ role: "user", content: nudge });
          markExploreToEditInjected(disciplineState);
          trajectory.emit(
            codingDisciplineEvent({
              kind: "explore_to_edit",
              turn,
              timestamp: nowIso(),
            }),
          );
        }

        if (pendingDisciplineHint) {
          messages.push({ role: "user", content: pendingDisciplineHint });
          pendingDisciplineHint = null;
        }

        if (pendingZeroDiffHint) {
          messages.push({ role: "user", content: pendingZeroDiffHint });
          pendingZeroDiffHint = null;
        }

        if (pendingCompletionGuardHint) {
          messages.push({ role: "user", content: pendingCompletionGuardHint });
          pendingCompletionGuardHint = null;
        }

        // X9-A: requirement-coverage gap-check (trailing user; KV prefix untouched).
        if (pendingRequirementCoverageHint) {
          messages.push({
            role: "user",
            content: pendingRequirementCoverageHint,
          });
          pendingRequirementCoverageHint = null;
        }

        // X10-A: post-green stop-guard steering (trailing user; KV prefix untouched).
        if (pendingPostGreenHint) {
          messages.push({
            role: "user",
            content: pendingPostGreenHint,
          });
          pendingPostGreenHint = null;
        }

        // X14: post-green ad-hoc failure wrap-up nudge.
        if (pendingPostGreenAdhocHint) {
          messages.push({
            role: "user",
            content: pendingPostGreenAdhocHint,
          });
          pendingPostGreenAdhocHint = null;
        }

        // X14: mid-loop coverage-gap hint (trailing user; KV prefix untouched).
        if (pendingMidLoopCoverageHint) {
          messages.push({
            role: "user",
            content: pendingMidLoopCoverageHint,
          });
          pendingMidLoopCoverageHint = null;
        }

        // X14: TS2307 / TS2552 missing-types pivot.
        if (pendingMissingTypesHint) {
          messages.push({
            role: "user",
            content: pendingMissingTypesHint,
          });
          pendingMissingTypesHint = null;
        }

        // X14.1: cross-file tunnel-vision anti-thrash pivot.
        if (pendingCrossFileTunnelHint) {
          messages.push({
            role: "user",
            content: pendingCrossFileTunnelHint,
          });
          pendingCrossFileTunnelHint = null;
        }

        // X11-A: dependency-signature hint after import/symbol diagnostics.
        if (pendingImportSymbolHint) {
          messages.push({
            role: "user",
            content: pendingImportSymbolHint,
          });
          pendingImportSymbolHint = null;
        }

        // X9-A: assertion-diff Hypothesis Pivot (trailing user; KV prefix untouched).
        if (pendingHypothesisPivotHint) {
          messages.push({
            role: "user",
            content: pendingHypothesisPivotHint,
          });
          pendingHypothesisPivotHint = null;
        }

        // X4-A: mid-run diagnostic pivot (trailing user; KV prefix untouched).
        if (pendingMidRunPivotHint) {
          messages.push({ role: "user", content: pendingMidRunPivotHint });
          pendingMidRunPivotHint = null;
        }

        // X6-A: oscillation / tunnel-vision directives (trailing user only).
        if (pendingOscillationHint) {
          messages.push({ role: "user", content: pendingOscillationHint });
          pendingOscillationHint = null;
        }

        if (pendingRuntimeVerifyHint) {
          messages.push({ role: "user", content: pendingRuntimeVerifyHint });
          pendingRuntimeVerifyHint = null;
        }

        // X7-A: clean-context mid-run critic (trailing user; KV prefix untouched).
        if (pendingCleanContextCriticHint) {
          messages.push({
            role: "user",
            content: pendingCleanContextCriticHint,
          });
          pendingCleanContextCriticHint = null;
        }

        // X2-A: mid-run steering drained after prior tool calls (trailing only).
        if (pendingSteeringHint) {
          messages.push({ role: "user", content: pendingSteeringHint });
          pendingSteeringHint = null;
        }

        // V30 Track A: time-to-first-edit / post-rollback zero-edit nudges.
        if (completionGuard) {
          completionGuard.observeTurnAfterRollback();
          const firstEditNudge = completionGuard.maybeTimeToFirstEditNudge({
            turn,
            toolCalls: trajectory.toolCallCount(),
            workspaceRoot: options.workspaceRoot,
          });
          if (firstEditNudge) {
            messages.push({ role: "user", content: firstEditNudge.message });
          }
        }

        if (pendingPostEditRepairHint) {
          messages.push({ role: "user", content: pendingPostEditRepairHint });
          pendingPostEditRepairHint = null;
        }

        if (runBudgetGuard) {
          const preVerdict = runBudgetGuard.evaluate();
          if (preVerdict.level === "hard_stop") {
            status = "budget_exhausted";
            stopReason = preVerdict.stopReason ?? "token_budget";
            trajectory.emit({
              kind: "budget",
              reason:
                preVerdict.stopReason === "cost_budget"
                  ? "cost_budget"
                  : "token_budget",
              detail: preVerdict.reason,
              timestamp: nowIso(),
              tokensUsed: preVerdict.tokensUsed,
              costUsd: preVerdict.costUsd,
            });
            break;
          }
        }

        // Soft-budget lower_tier is expressed via preferLowerCost on the router.
        const effectivePhase: ModelPhase = tieringRuntime
          ? inferModelPhase({
              turn,
              ...(tieringRuntime.phaseOverride
                ? { phaseOverride: tieringRuntime.phaseOverride }
                : {}),
              planningEnabled: hooks.planning.enabled,
              hasPlan: Boolean(planningMachine?.getPlan()),
              previousToolNames,
            })
          : "coder";

        const routedSelection = tieringRuntime
          ? tieringRuntime.router.route({
              phase: effectivePhase,
              ...(preferLowerCost ? { preferLowerCost: true } : {}),
            })
          : null;

        const turnStartedAt = nowIso();
        const turnStartedMs = Date.now();
        trajectory.emit({
          kind: "turn_started",
          turn,
          timestamp: turnStartedAt,
        });
        emitRunEvent({
          type: "step_started",
          step: {
            id: `turn_${turn}`,
            label: `AgentToolLoop turn ${turn}`,
            kind: "plan",
            status: "running",
            relatedNodeIds: [],
            relatedFiles: [],
          },
        });

        // X6-A / X5-C: Turn-1 repo experience — user context ONLY (never system).
        if (capabilityRuntime && turn === startTurn && !continuingSession) {
          const turnOne = lazyGetTurnOneRepoExperience({
            runtime: capabilityRuntime,
            taskPrompt: options.userPrompt,
            maxTokens: 120,
          });
          if (turnOne?.injection?.trim()) {
            messages.push({
              role: "user",
              content: turnOne.injection.trim(),
            });
          }
        }

        // V10-4 / V11-1: watermark micro-compactor (prefix-preserving; on by default).
        if (microCompactor.enabled) {
          const micro = applyMicroCompactorToMessages(messages, microCompactor);
          messages = micro.messages;
          if (micro.compacted) {
            trajectory.emit({
              kind: "compaction",
              compacted: true,
              reason: micro.reason,
              turn,
              timestamp: nowIso(),
              tokenEstimateBefore: micro.tokensBefore,
              tokenEstimateAfter: micro.tokensAfter,
            });
          }
        }

        // V27 Track A: long-horizon stale read-only tool-output compaction
        // (KV-cache prefix preserved; edit diffs + recent turns untouched).
        if (longHorizonCompaction.enabled) {
          const longHorizon = applyLongHorizonCompactionToMessages(
            messages,
            longHorizonCompaction,
          );
          messages = longHorizon.messages;
          if (longHorizon.compacted) {
            compactedToolOutputsTotal += longHorizon.compactedToolOutputs;
            compactedCharsSavedTotal += longHorizon.compactedCharsSaved;
            trajectory.emit({
              kind: "compaction",
              compacted: true,
              reason: longHorizon.reason,
              turn,
              timestamp: nowIso(),
              tokenEstimateBefore: longHorizon.tokensBefore,
              tokenEstimateAfter: longHorizon.tokensAfter,
            });
          }
        }

        // X6-A / X5-D: adaptive late-turn compaction under turn/context pressure.
        // System prefix stays 100% byte-identical (cachePrefixStable).
        // Important: use the *live* system message bytes (session continuity may
        // keep a prior frozen prefix that differs from this run's constructed
        // effectiveSystemPrompt) — never overwrite messages[0].
        if (adaptivePressureOpt.enabled) {
          try {
            const liveSystemPrefix =
              messages.find((m) => m.role === "system")?.content ??
              effectiveSystemPrompt;
            const adaptive = applyAdaptivePressureToLoopMessages({
              messages,
              currentTurn: turn,
              maxTurns,
              testsPassed:
                lastVerificationPassTurn > 0 &&
                !editOscillationState?.testsFailing,
              systemPrefixText: liveSystemPrefix,
              ...(adaptivePressureOpt.contextTokenBudget !== undefined
                ? {
                    contextTokenBudget: adaptivePressureOpt.contextTokenBudget,
                  }
                : {}),
            });
            messages = adaptive.messages;
            accumulateAdaptivePressureTelemetry(
              adaptivePressureTelemetry,
              adaptive.telemetry,
            );
            if (adaptive.applied) {
              trajectory.emit({
                kind: "compaction",
                compacted: true,
                reason: `x6_adaptive_turn_pressure:${adaptive.telemetry.reason}`,
                turn,
                timestamp: nowIso(),
              });
            }
          } catch {
            // Adaptive pressure must never crash the live loop.
          }
        }

        const modelResponse = await activeModel.completeTurn({
          turn,
          systemPrompt: effectiveSystemPrompt,
          userPrompt: options.userPrompt,
          messages: [...messages],
          tools: modelTools,
          ...(options.signal ? { signal: options.signal } : {}),
          ...(routedSelection
            ? {
                phase: routedSelection.phase,
                modelId: routedSelection.modelId,
                effort: routedSelection.effort,
                ...(routedSelection.maxOutputTokens !== undefined
                  ? { maxOutputTokens: routedSelection.maxOutputTokens }
                  : {}),
              }
            : {}),
        });
        trajectory.addUsage(modelResponse.usage);
        finalOutput = modelResponse.output ?? "";

        const selectionMeta =
          routedModel?.lastTurnMeta()?.selection ?? routedSelection;
        const turnPhase = selectionMeta?.phase ?? effectivePhase;

        if (tieringRuntime && selectionMeta) {
          trajectory.emit({
            kind: "model_tier",
            turn,
            phase: selectionMeta.phase,
            modelId: selectionMeta.modelId,
            provider: selectionMeta.provider,
            tier: selectionMeta.tier,
            effort: selectionMeta.effort,
            usedFallback: selectionMeta.usedFallback,
            ...(selectionMeta.fallbackReason
              ? { fallbackReason: selectionMeta.fallbackReason }
              : {}),
            timestamp: nowIso(),
          });
        }

        if (promptCacheTracker && prefixSnapshot) {
          const cacheTelemetry = promptCacheTracker.record({
            turn,
            phase: turnPhase,
            snapshot: prefixSnapshot,
            modelId: selectionMeta?.modelId ?? "primary",
            inputTokens: modelResponse.usage?.inputTokens ?? 0,
            outputTokens: modelResponse.usage?.outputTokens ?? 0,
            ...(modelResponse.usage?.cacheReadInputTokens !== undefined
              ? {
                  cacheReadInputTokens:
                    modelResponse.usage.cacheReadInputTokens,
                }
              : {}),
            ...(modelResponse.usage?.cacheCreationInputTokens !== undefined
              ? {
                  cacheCreationInputTokens:
                    modelResponse.usage.cacheCreationInputTokens,
                }
              : {}),
          });
          trajectory.emit({
            kind: "prompt_cache",
            turn,
            phase: cacheTelemetry.phase,
            prefixHash: cacheTelemetry.prefixHash,
            prefixStable: cacheTelemetry.prefixStable,
            estimatedPrefixTokens: cacheTelemetry.estimatedPrefixTokens,
            ...(cacheTelemetry.cacheReadInputTokens !== undefined
              ? {
                  cacheReadInputTokens: cacheTelemetry.cacheReadInputTokens,
                }
              : {}),
            ...(cacheTelemetry.cacheCreationInputTokens !== undefined
              ? {
                  cacheCreationInputTokens:
                    cacheTelemetry.cacheCreationInputTokens,
                }
              : {}),
            modelId: cacheTelemetry.modelId,
            timestamp: nowIso(),
          });
        }

        // X2-A: PromptCacheMonitor records the frozen system prefix each turn
        // (byte-stable alongside V17 PromptCacheTelemetryTracker).
        recordX2PrefixHash(x2CacheBudget, x2Adoption, {
          turn,
          prefixText: effectiveSystemPrompt,
        });

        // X2-A TaskBudgetController: soft → compact/downgrade; hard → pause.
        if (x2CacheBudget?.budget) {
          const budgetDirective = x2CacheBudget.budget.record({
            inputTokens: modelResponse.usage?.inputTokens ?? 0,
            outputTokens: modelResponse.usage?.outputTokens ?? 0,
            ...(modelResponse.usage?.cacheReadInputTokens !== undefined
              ? {
                  cachedInputTokens: modelResponse.usage.cacheReadInputTokens,
                }
              : {}),
          });
          if (budgetDirective.action === "compact_and_downgrade") {
            x2Adoption.budgetCompactSignals += 1;
            preferLowerCost = true;
            if (compactionHook) forceCompactOnce = true;
            trajectory.emit({
              kind: "budget",
              reason: "soft_token_warning",
              detail: `x2_task_budget: ${budgetDirective.reason}`,
              timestamp: nowIso(),
              tokensUsed: budgetDirective.totals.totalTokens,
              costUsd: budgetDirective.totals.estimatedCostUsd,
            });
          } else if (budgetDirective.action === "pause_for_approval") {
            x2Adoption.budgetPauseSignals += 1;
            status = "budget_exhausted";
            stopReason = "token_budget";
            trajectory.emit({
              kind: "budget",
              reason: "token_budget",
              detail: `x2_task_budget: ${budgetDirective.reason}`,
              timestamp: nowIso(),
              tokensUsed: budgetDirective.totals.totalTokens,
              costUsd: budgetDirective.totals.estimatedCostUsd,
            });
          }
        }

        if (runBudgetGuard) {
          const verdict = runBudgetGuard.record({
            phase: turnPhase,
            inputTokens: modelResponse.usage?.inputTokens ?? 0,
            outputTokens: modelResponse.usage?.outputTokens ?? 0,
            ...(modelResponse.usage?.cacheReadInputTokens !== undefined
              ? {
                  cacheReadInputTokens:
                    modelResponse.usage.cacheReadInputTokens,
                }
              : {}),
            ...(modelResponse.usage?.cacheCreationInputTokens !== undefined
              ? {
                  cacheCreationInputTokens:
                    modelResponse.usage.cacheCreationInputTokens,
                }
              : {}),
          });
          if (verdict.level === "soft_warning" && runBudgetGuard.consumeSoftWarning()) {
            preferLowerCost =
              verdict.softAction === "lower_tier" || preferLowerCost;
            if (verdict.softAction === "compact" && compactionHook) {
              forceCompactOnce = true;
            }
            trajectory.emit({
              kind: "budget",
              reason:
                verdict.softAction === "lower_tier"
                  ? "soft_cost_warning"
                  : "soft_token_warning",
              detail: `${verdict.reason}; action=${verdict.softAction ?? "none"}`,
              timestamp: nowIso(),
              tokensUsed: verdict.tokensUsed,
              costUsd: verdict.costUsd,
            });
          }
          if (verdict.level === "hard_stop") {
            status = "budget_exhausted";
            stopReason = verdict.stopReason ?? "token_budget";
            trajectory.emit({
              kind: "budget",
              reason:
                verdict.stopReason === "cost_budget"
                  ? "cost_budget"
                  : "token_budget",
              detail: verdict.reason,
              timestamp: nowIso(),
              tokensUsed: verdict.tokensUsed,
              costUsd: verdict.costUsd,
            });
          }
        }

        const hardStopped =
          status === "budget_exhausted" &&
          (Boolean(runBudgetGuard) || Boolean(x2CacheBudget?.budget));
        const toolCalls = hardStopped ? [] : (modelResponse.toolCalls ?? []);
        messages.push({
          role: "assistant",
          content: finalOutput,
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
        });

        const turnToolResults: AgentToolCallResult[] = [];
        const turnDiffs: AgentFileDiffRecord[] = [];
        const turnVerifications: AgentVerificationRecord[] = [];
        const stepSideEffectIds: string[] = [];
        let haltStuckLoop = false;

        if (toolCalls.length > 0) {
          const { toExecute, skipped } = filterToolCallsForResume(
            toolCalls,
            durability.completedSideEffectIds,
            (name) => registry.isReadOnly(name),
          );

          for (const skippedCall of skipped) {
            const skippedResult: AgentToolCallResult = {
              callId: skippedCall.id,
              toolName: skippedCall.name,
              ok: true,
              content: JSON.stringify({
                ok: true,
                skipped: true,
                reason: "already_completed_in_checkpoint",
                sideEffectId: sideEffectIdForToolCall(skippedCall),
              }),
              durationMs: 0,
              data: {
                skipped: true,
                sideEffectId: sideEffectIdForToolCall(skippedCall),
              },
            };
            turnToolResults.push(skippedResult);
            messages.push({
              role: "tool",
              toolCallId: skippedResult.callId,
              content: summarizeToolResultForModel(skippedResult),
            });
          }

          if (toExecute.length > 0) {
            // X2-A opt-in: lightweight turn checkpoint before mutating tools.
            // Does not replace V30 CompletionAndCheckpointGuard.
            const hasMutating = toExecute.some(
              (call) => !registry.isReadOnly(call.name),
            );
            if (hasMutating && x2TimeMachine.checkpoints) {
              try {
                x2TimeMachine.checkpoints.createCheckpoint({
                  turn,
                  label: `pre-tools-turn-${turn}`,
                });
                x2Adoption.turnCheckpoints += 1;
              } catch {
                // Non-fatal: time-machine is best-effort.
              }
            }

            const executed = await this.executeToolCalls(
              toExecute,
              registry,
              execCtx,
              turn,
              trajectory,
              emitRunEvent,
              deadEndBreaker,
              deadEndRollback,
              parallelReadTelemetry,
            );
            for (const result of executed) {
              turnToolResults.push(result);
              if (result.fileDiffs) turnDiffs.push(...result.fileDiffs);
              if (result.verification) {
                turnVerifications.push(result.verification);
              }
              messages.push({
                role: "tool",
                toolCallId: result.callId,
                content: summarizeToolResultForModel(result),
                ...(result.isError ? { isError: true } : {}),
              });

              const call = toExecute.find((item) => item.id === result.callId);
              if (call && !registry.isReadOnly(call.name) && result.ok) {
                const sideId = sideEffectIdForToolCall(call);
                stepSideEffectIds.push(sideId);
                durability.completedSideEffectIds.add(sideId);
              }

              // V19/V20: track source edits vs verification for post-final-edit gate.
              if (
                result.ok &&
                ((result.fileDiffs && result.fileDiffs.length > 0) ||
                  isWorkspaceEditToolName(result.toolName))
              ) {
                lastSourceEditTurn = turn;
                deadEndRollback?.observeSourceEdit();
                // X4-A: a real source edit breaks the bash-fail tunnel streak.
                resetMidRunPivotStreakOnSourceEdit(midRunPivotState);
                // X8-A: source edit resets hang probe-spin streak.
                noteSourceEditForHangEscalation({
                  state: hangToCriticState,
                  paths: [
                    ...(result.fileDiffs?.map((d) => d.path) ?? []),
                    ...(typeof result.data?.path === "string"
                      ? [result.data.path]
                      : []),
                  ],
                });
                const touchedPaths: string[] = [];
                if (result.fileDiffs) {
                  for (const d of result.fileDiffs) touchedPaths.push(d.path);
                } else if (
                  typeof result.data?.path === "string" &&
                  result.data.path.trim()
                ) {
                  touchedPaths.push(result.data.path);
                }
                completionGuard?.observeSourceEdit(touchedPaths);
                if (touchedPaths.length > 0) {
                  syncRouteSignals(routeSignals, { touchedPaths });
                }
                if (
                  result.fileDiffs?.some((d) =>
                    /\.(?:[cm]?js)$/iu.test(d.path),
                  )
                ) {
                  // Heuristic: any JS server edit may need HTTP/SSE behavioral check.
                  pendingHttpSseBehavioralCheck = true;
                }
                const editedContents = String(result.content ?? "");
                if (
                  /text\/event-stream|createServer|\/api\/events|event-stream/i.test(
                    editedContents,
                  )
                ) {
                  pendingHttpSseBehavioralCheck = true;
                }
              }
              let completionGuardObservedThisResult = false;
              if (result.verification?.ok === true) {
                // V27.1: generic bash `verification.ok` (every exit-0 shell
                // attaches one) must NOT latch lastVerificationPassed —
                // that false-greened `/tmp` debug scripts and then hard-blocked
                // the real `node --test` run. Only official repo test runners
                // (and DiffVerifier with testsSkipped===false) latch green.
                const verifyCmd =
                  typeof call?.arguments?.command === "string"
                    ? call.arguments.command
                    : "";
                if (looksLikeVerificationCommand(verifyCmd)) {
                  lastVerificationPassTurn = turn;
                  // X3-A: canonical test exit 0 → immutable Golden Checkpoint.
                  if (shouldLockGoldenFromCommand(verifyCmd)) {
                    lockImmutableGoldenCheckpoint(
                      deadEndRollback,
                      options.workspaceRoot,
                    );
                  } else {
                    deadEndRollback?.refreshGreenCheckpoint(
                      options.workspaceRoot,
                    );
                  }
                  deadEndRollback?.observeVerificationOrBash({
                    ok: true,
                    isCanonicalTest: true,
                  });
                  deadEndBreaker?.observeVerificationPassed();
                  completionGuard?.observeTestOutput({
                    output: String(
                      result.content ?? result.verification.summary ?? "",
                    ),
                    workspaceRoot: options.workspaceRoot,
                    turn,
                    isVerificationCommand: true,
                  });
                  completionGuardObservedThisResult = true;
                  // X10-A: latch last-green only when coverage is also satisfied.
                  if (postGreenEnabled) {
                    // Ensure bash-written paths are visible before the coverage check.
                    reconcileEditedFilesFromGit({
                      workspaceRoot: options.workspaceRoot,
                      editedFiles: zeroDiffState.filesEdited,
                    });
                    const coverageOk = isRequirementCoverageSatisfied({
                      userPrompt: options.userPrompt,
                      workspaceRoot: options.workspaceRoot,
                      editedFiles: zeroDiffState.filesEdited,
                    });
                    await observeOfficialVerificationGreen({
                      state: postGreenGuard,
                      command: verifyCmd,
                      exitCode: result.verification.exitCode ?? 0,
                      turn,
                      coverageSatisfied: coverageOk,
                      workspaceRoot: options.workspaceRoot,
                      captureSnapshot: captureLastGreen,
                    });
                  }
                  // X14: always record last-green snapshot on official exit 0
                  // (independent of coverage latch) for terminal restore.
                  if (includeBuiltins) {
                    await observeLastGreenVerification({
                      state: lastGreenRecovery,
                      command: verifyCmd,
                      exitCode: result.verification.exitCode ?? 0,
                      turn,
                      workspaceRoot: options.workspaceRoot,
                      captureSnapshot: captureLastGreen,
                    });
                  }
                }
              } else if (result.verification && result.verification.ok === false) {
                const verifyCmd =
                  typeof call?.arguments?.command === "string"
                    ? call.arguments.command
                    : "";
                const canonical =
                  classifyTestCommand(verifyCmd) === "canonical";
                deadEndRollback?.observeVerificationOrBash({
                  ok: false,
                  content: result.verification.summary,
                  isCanonicalTest: canonical,
                });
                // V27.1: clear green only for official test failures (or leave
                // soft-fail clearing to observeBashResult). Avoid wiping a
                // real green latch when an incidental `false`/`cat` fails.
                if (looksLikeVerificationCommand(verifyCmd)) {
                  deadEndBreaker?.observeVerificationFailed();
                  if (postGreenEnabled) {
                    observePostGreenRegression({ state: postGreenGuard });
                  }
                  completionGuard?.observeTestOutput({
                    output: String(
                      result.content ?? result.verification.summary ?? "",
                    ),
                    workspaceRoot: options.workspaceRoot,
                    turn,
                    isVerificationCommand: true,
                  });
                  completionGuardObservedThisResult = true;
                }
              }

              // X4-A: mid-run pivot accounting (independent of dead-end breaker).
              if (call) {
                const toolLower = result.toolName.toLowerCase();
                if (toolLower === "bash" || toolLower === "run_shell") {
                  const bashCmd =
                    typeof call.arguments?.command === "string"
                      ? call.arguments.command
                      : "";
                  const bashOk = result.ok && !result.isError;
                  observeMidRunBashVerification({
                    state: midRunPivotState,
                    command: bashCmd,
                    ok: bashOk,
                    turn,
                    output: String(result.content ?? ""),
                  });
                  if (
                    editOscillationState &&
                    looksLikeVerificationCommand(bashCmd)
                  ) {
                    observeEditOscillationTests({
                      state: editOscillationState,
                      ok: bashOk,
                    });
                  }

                  // X14: once official verification passed, nudge on subsequent
                  // ad-hoc / probe failures or timeouts (wrap up, don't destabilize).
                  if (
                    includeBuiltins &&
                    !pendingPostGreenAdhocHint &&
                    lastGreenRecovery.hasPassedVerification
                  ) {
                    const hangKillsForAdhoc = Number(
                      result.data?.testHangKills ?? 0,
                    );
                    const timedOutAdhoc =
                      result.data?.testHangDetected === true ||
                      hangKillsForAdhoc > 0 ||
                      result.data?.timedOut === true;
                    const adhocNudge = evaluatePostGreenAdHocFailureNudge({
                      state: lastGreenRecovery,
                      command: bashCmd,
                      failedOrTimedOut:
                        (!bashOk || timedOutAdhoc) &&
                        !looksLikeVerificationCommand(bashCmd),
                    });
                    if (adhocNudge) {
                      pendingPostGreenAdhocHint = adhocNudge;
                    }
                  }

                  // X14 / X14.1: TS2307 / TS2552 pivot from verification /
                  // bash stdout+stderr (tsc / vitest), not content alone.
                  if (includeBuiltins && !pendingMissingTypesHint) {
                    const diagnosticText = collectMissingTypesDiagnosticText({
                      content: result.content,
                      data: result.data ?? null,
                      verification: result.verification ?? null,
                    });
                    const pivot = evaluateMissingTypesPivot({
                      state: missingTypesPivot,
                      diagnosticText,
                    });
                    if (pivot) {
                      pendingMissingTypesHint = pivot.message;
                      trajectory.emit(
                        missingTypesPivotEvent({
                          turn,
                          timestamp: nowIso(),
                          code: pivot.hit.code,
                          target: pivot.hit.target,
                          pivotIndex: missingTypesPivot.pivotsInjected,
                        }),
                      );
                    }
                  }

                  // X14.1: track verification failures for cross-file tunnel.
                  if (
                    includeBuiltins &&
                    looksLikeVerificationCommand(bashCmd)
                  ) {
                    observeCrossFileTunnelVerification({
                      state: crossFileTunnelPivot,
                      ok: bashOk,
                      output: String(result.content ?? ""),
                    });
                  }

                  // X8-A: hang-kill + non-mutating probe spin accounting.
                  // The hang-killed test command itself is NOT a probe — only
                  // subsequent non-mutating bash turns after the kill count.
                  const hangKills = Number(result.data?.testHangKills ?? 0);
                  const hangDetected =
                    result.data?.testHangDetected === true || hangKills > 0;
                  if (hangDetected) {
                    noteHangKill({
                      state: hangToCriticState,
                      command: bashCmd,
                      excerpt: String(
                        result.data?.hangDiagnostic ??
                          result.content ??
                          "",
                      ),
                      kills: hangKills > 0 ? hangKills : 1,
                    });
                    if (postGreenEnabled) {
                      observePostGreenRegression({
                        state: postGreenGuard,
                        hang: true,
                      });
                    }
                  } else {
                    const mutatedFiles = Array.isArray(
                      result.data?.mutatedFiles,
                    )
                      ? (result.data.mutatedFiles as string[])
                      : [];
                    if (
                      result.data?.bashEditDetected === true ||
                      mutatedFiles.some((p) =>
                        /\.(?:[cm]?[jt]sx?|mjs|cjs)$/i.test(p),
                      )
                    ) {
                      noteSourceEditForHangEscalation({
                        state: hangToCriticState,
                        paths: mutatedFiles,
                      });
                    } else if (
                      isNonMutatingBashProbe({
                        toolName: result.toolName,
                        command: bashCmd,
                        ok: bashOk,
                        ...(result.data?.bashEditDetected === true
                          ? { bashEditDetected: true }
                          : {}),
                        mutatedFiles,
                        ...(isSchemaValidationToolFailure({
                          content: result.content,
                          data: result.data ?? null,
                        })
                          ? { schemaValidationError: true }
                          : {}),
                      })
                    ) {
                      noteNonMutatingBashProbe({ state: hangToCriticState });
                    }
                  }
                }
              }

              // X6-A: A→B→A content-hash oscillation + tunnel-vision breaker.
              if (
                editOscillationState &&
                result.ok &&
                result.fileDiffs &&
                result.fileDiffs.length > 0
              ) {
                for (const diff of result.fileDiffs) {
                  const directive = observeSuccessfulEditHash({
                    state: editOscillationState,
                    edit: {
                      path: diff.path,
                      ...(diff.beforeSha256
                        ? { beforeSha256: diff.beforeSha256 }
                        : {}),
                      ...(diff.afterSha256
                        ? { afterSha256: diff.afterSha256 }
                        : {}),
                    },
                    userPrompt: options.userPrompt,
                    workspaceRoot: options.workspaceRoot,
                    ...(protectedPaths.length > 0
                      ? { protectedPaths }
                      : {}),
                  });
                  if (directive) {
                    let message = directive.message;
                    if (capabilityRuntime) {
                      const impacted = lazyGetImpactedSymbolsContext({
                        runtime: capabilityRuntime,
                        failingFile: diff.path,
                        maxTokens: 150,
                      });
                      const siblings = collectSymbolGraphSiblingPaths(
                        impacted,
                        diff.path,
                      );
                      if (siblings.length > 0 || impacted?.context) {
                        message = appendSymbolGraphToPivot(
                          message,
                          impacted,
                        );
                      }
                    }
                    pendingOscillationHint = message;
                    // Oscillation also counts as a dead-end style pivot signal.
                    deadEndBreakerTriggers += 1;
                    syncRouteSignals(routeSignals, {
                      deadEndBreakerTriggers,
                      errorsOrRetries: errorsOrRetries + 1,
                    });
                    errorsOrRetries += 1;
                  }
                }
              }

              // X14.1: track edit_file / write_file / bash source mutations for
              // single-file tunnel-vision detection.
              if (includeBuiltins && result.ok) {
                const editPaths: string[] = [];
                if (result.fileDiffs && result.fileDiffs.length > 0) {
                  for (const diff of result.fileDiffs) {
                    if (diff.path) editPaths.push(diff.path);
                  }
                } else if (
                  typeof result.data?.path === "string" &&
                  result.data.path.trim() &&
                  (result.toolName.toLowerCase() === "edit_file" ||
                    result.toolName.toLowerCase() === "write_file" ||
                    result.toolName.toLowerCase() === "edit_file_patch" ||
                    result.toolName.toLowerCase() === "edit_patch")
                ) {
                  editPaths.push(result.data.path);
                }
                const bashMutated = Array.isArray(result.data?.mutatedFiles)
                  ? (result.data.mutatedFiles as string[])
                  : [];
                if (
                  (result.toolName.toLowerCase() === "bash" ||
                    result.toolName.toLowerCase() === "run_shell") &&
                  (result.data?.bashEditDetected === true ||
                    bashMutated.length > 0)
                ) {
                  editPaths.push(...bashMutated);
                }
                if (editPaths.length > 0) {
                  observeCrossFileTunnelEdits({
                    state: crossFileTunnelPivot,
                    paths: editPaths,
                  });
                }
              }

              if (deadEndBreaker && call) {
                const toolLower = result.toolName.toLowerCase();
                if (toolLower === "edit_file" || toolLower === "write_file") {
                  const noOp =
                    result.ok &&
                    (!result.fileDiffs || result.fileDiffs.length === 0) &&
                    (result.data?.changed === false ||
                      /no-op|No content change/i.test(result.content));
                  // Blocked duplicates already recorded inside executeOne.
                  if (result.data?.deadEndBlocked !== true) {
                    const sliceWarning = deadEndBreaker.observeEditResult({
                      toolName: result.toolName,
                      arguments: call.arguments ?? {},
                      ok: result.ok,
                      ...(noOp ? { noOp: true } : {}),
                      content: result.content,
                      workspaceRoot: options.workspaceRoot,
                    });
                    // X3-A strike 2: inject the actual 40-line file slice so the
                    // model sees why the edit is a no-op / mismatch.
                    if (sliceWarning) {
                      result.content = `${result.content}\n\n${sliceWarning.content}`;
                      const msg = messages[messages.length - 1];
                      if (msg?.role === "tool" && msg.toolCallId === result.callId) {
                        msg.content = summarizeToolResultForModel(result);
                      }
                    }
                  }
                  // X9-A: track last edit path for Hypothesis Pivot ban.
                  const editPath =
                    typeof call.arguments?.path === "string"
                      ? call.arguments.path
                      : result.fileDiffs?.[0]?.path;
                  observeHypothesisPivotEdit({
                    state: hypothesisPivotState,
                    ...(editPath ? { path: editPath } : {}),
                    ok: result.ok,
                    noOp: noOp === true,
                  });
                }
                if (toolLower === "bash" || toolLower === "run_shell") {
                  const command =
                    typeof call.arguments?.command === "string"
                      ? call.arguments.command
                      : "";
                  if (
                    result.ok &&
                    !result.isError &&
                    looksLikeBehavioralRuntimeProbe(command)
                  ) {
                    lastBehavioralProbeTurn = turn;
                    pendingHttpSseBehavioralCheck = false;
                    // A real runtime probe after the final edit counts as
                    // behavioral verification for the completion gate.
                    if (lastSourceEditTurn > 0) {
                      lastVerificationPassTurn = Math.max(
                        lastVerificationPassTurn,
                        turn,
                      );
                      lastVerifierBehavioralIncomplete = false;
                    }
                  }
                  // Hard-blocked bash already observed inside executeOne.
                  if (result.data?.deadEndBlocked !== true) {
                    const pivot = deadEndBreaker.observeBashResult({
                      toolName: result.toolName,
                      arguments: call.arguments ?? {},
                      ok: result.ok,
                      ...(result.isError ? { isError: true } : {}),
                      content: result.content,
                      turn,
                    });
                    // V24/V27.1: edit→fail cycles only for official repo test
                    // runners (ignore incidental `ls` / `cat` / `/tmp` probes).
                    const bashCmd =
                      typeof call.arguments?.command === "string"
                        ? call.arguments.command
                        : "";
                    const testOrVerifyLike =
                      looksLikeVerificationCommand(bashCmd);
                    const canonical =
                      classifyTestCommand(bashCmd) === "canonical";
                    if (testOrVerifyLike) {
                      const verifyOk = result.ok && !result.isError;
                      deadEndRollback?.observeVerificationOrBash({
                        ok: verifyOk,
                        content: result.content,
                        isCanonicalTest: canonical,
                      });
                      if (!completionGuardObservedThisResult) {
                        completionGuard?.observeTestOutput({
                          output: String(result.content ?? ""),
                          workspaceRoot: options.workspaceRoot,
                          turn,
                          isVerificationCommand: true,
                        });
                      }
                      if (verifyOk && lastSourceEditTurn > 0) {
                        // X3-A: lock immutable Golden Checkpoint on canonical pass.
                        if (canonical) {
                          lockImmutableGoldenCheckpoint(
                            deadEndRollback,
                            options.workspaceRoot,
                          );
                        } else {
                          deadEndRollback?.refreshGreenCheckpoint(
                            options.workspaceRoot,
                          );
                        }
                        deadEndBreaker.observeVerificationPassed();
                      } else if (!verifyOk) {
                        deadEndBreaker.observeVerificationFailed();
                      }
                    } else if (!canonical) {
                      // X3-A: ad-hoc probes never drive rollback fail-cycles.
                      deadEndRollback?.observeVerificationOrBash({
                        ok: result.ok && !result.isError,
                        content: result.content,
                        isCanonicalTest: false,
                      });
                    }
                    if (pivot) {
                      // Pivot / hard-block / soft_nudge surface as trailing
                      // user nudges; hard-block also fails the tool call
                      // itself (see executeOne).
                      pendingDeadEndHint = pivot.userMessage;
                      deadEndBreakerTriggers += 1;
                      // V23: escalate the NEXT LLM call to flagship immediately.
                      syncRouteSignals(routeSignals, {
                        deadEndBreakerTriggers,
                        errorsOrRetries: errorsOrRetries + 1,
                      });
                      errorsOrRetries += 1;
                      trajectory.emit({
                        kind: "stuck_loop",
                        intervention: {
                          kind: "reflect",
                          reason: "repeated_failure",
                          fingerprint: pivot.fingerprint,
                          consecutiveCount: pivot.streak,
                          systemMessage: pivot.userMessage,
                        },
                        turn,
                        timestamp: nowIso(),
                      });
                    }

                    // X9-A: record failing assertion blobs for Hypothesis Pivot.
                    if (
                      testOrVerifyLike &&
                      !(result.ok && !result.isError)
                    ) {
                      const sig = fingerprintTestFailureOutput(
                        String(result.content ?? ""),
                      );
                      observeHypothesisPivotFailingOutput({
                        state: hypothesisPivotState,
                        output: String(result.content ?? ""),
                        signature: sig,
                      });
                    }

                    // X9-A: when dead-end pressure hits threshold, replace the
                    // generic pivot with a structured assertion-diff Hypothesis
                    // Pivot (still capped; never mutates the KV-cache prefix).
                    if (
                      !pendingHypothesisPivotHint &&
                      shouldInjectHypothesisPivot({
                        state: hypothesisPivotState,
                        deadEndCount: deadEndBreakerTriggers,
                        consecutiveSameFailingSignature:
                          deadEndBreaker.getConsecutiveSameFailingSignature(),
                      })
                    ) {
                      const pivotMsg = buildHypothesisPivotMessage({
                        state: hypothesisPivotState,
                        deadEndCount: deadEndBreakerTriggers,
                      });
                      pendingHypothesisPivotHint = pivotMsg;
                      // Prefer the structured pivot over the generic dead-end copy.
                      pendingDeadEndHint = null;
                      const diff = extractAssertionDiff(
                        hypothesisPivotState.lastFailingOutput,
                      );
                      trajectory.emit(
                        hypothesisPivotEvent({
                          turn,
                          timestamp: nowIso(),
                          pivotIndex: hypothesisPivotState.pivotsInjected,
                          deadEndCount: deadEndBreakerTriggers,
                          expected: diff.expected,
                          received: diff.received,
                        }),
                      );
                    }
                  } else if (
                    typeof result.content === "string" &&
                    /hard-blocked|ZERO source edits|zero-edit exit-0/i.test(
                      result.content,
                    )
                  ) {
                    // Surface the hard-block as a trailing user pivot once.
                    pendingDeadEndHint = result.content;
                    deadEndBreakerTriggers += 1;
                    syncRouteSignals(routeSignals, {
                      deadEndBreakerTriggers,
                      errorsOrRetries: errorsOrRetries + 1,
                    });
                    errorsOrRetries += 1;

                    // X9-A: hard-block also counts toward Hypothesis Pivot.
                    if (
                      !pendingHypothesisPivotHint &&
                      shouldInjectHypothesisPivot({
                        state: hypothesisPivotState,
                        deadEndCount: deadEndBreakerTriggers,
                        consecutiveSameFailingSignature:
                          deadEndBreaker.getConsecutiveSameFailingSignature(),
                      })
                    ) {
                      const pivotMsg = buildHypothesisPivotMessage({
                        state: hypothesisPivotState,
                        deadEndCount: deadEndBreakerTriggers,
                      });
                      pendingHypothesisPivotHint = pivotMsg;
                      pendingDeadEndHint = null;
                      const diff = extractAssertionDiff(
                        hypothesisPivotState.lastFailingOutput,
                      );
                      trajectory.emit(
                        hypothesisPivotEvent({
                          turn,
                          timestamp: nowIso(),
                          pivotIndex: hypothesisPivotState.pivotsInjected,
                          deadEndCount: deadEndBreakerTriggers,
                          expected: diff.expected,
                          received: diff.received,
                        }),
                      );
                    }
                  }

                  // V24 Path #3 + V30 Track A: at most one rollback per run.
                  // Gate: never while test scores are improving; only after
                  // ≥3 consecutive flat/regressed edit→test cycles (when
                  // scores were observed). After a legacy empty/green wipe,
                  // immediately re-apply bestCheckpoint when it has edits so
                  // partial progress is not lost to HEAD amnesia.
                  if (
                    deadEndRollback &&
                    (completionGuard?.shouldAllowDeadEndRollback() ?? true)
                  ) {
                    const action = deadEndRollback.maybeRollback({
                      workspaceRoot: options.workspaceRoot,
                      deadEndBreakerTriggers,
                    });
                    if (action) {
                      deadEndRollbacks = deadEndRollback.getDeadEndRollbacks();
                      let rollbackUserMessage = action.userMessage;
                      let restoredPaths = action.result.restoredPaths;
                      let rollbackBackend = action.rollbackBackend;
                      let attemptLedger = "";

                      // V30: restore bestCheckpoint (non-empty progress) over
                      // the destructive empty-HEAD wipe when available.
                      if (completionGuard?.hasBestCheckpointWithEdits()) {
                        const best = completionGuard.restoreBestCheckpoint(
                          options.workspaceRoot,
                        );
                        if (best) {
                          restoredPaths = best.restoredPaths;
                          rollbackBackend = best.checkpoint.backend;
                          attemptLedger = best.ledger;
                          rollbackUserMessage =
                            `Dead-end rollback: restored ` +
                            `${best.restoredPaths.length} file(s) to the best ` +
                            `scored progress ` +
                            `(${best.checkpoint.score.passed} passed / ` +
                            `${best.checkpoint.score.failed} failed) instead of ` +
                            `wiping to empty HEAD.`;
                        }
                      }
                      if (!attemptLedger && completionGuard) {
                        attemptLedger = completionGuard.buildLedgerForPrune(
                          completionGuard.getTelemetry()
                            .bestCheckpointRestores > 0,
                        );
                      }

                      // V28 Track B: 1-shot clean-context architectural
                      // diagnosis (zero prior tunnel-vision turns). Errors /
                      // timeouts never crash the loop — keep default message.
                      // X14.1: when stuck on a single file, enrich with the
                      // failing assertion diff + sibling source file list.
                      let diagnosisText = "";
                      if (rollbackDiagnosis.enabled) {
                        try {
                          const crossFileEnrichment =
                            buildCrossFileCriticEnrichment({
                              state: crossFileTunnelPivot,
                              workspaceRoot: options.workspaceRoot,
                            });
                          const workspaceFiles = listWorkspaceFilesForDiagnosis(
                            options.workspaceRoot,
                          );
                          const failingOutputBase =
                            action.failureSignature ??
                            crossFileTunnelPivot.lastFailingOutput ??
                            "";
                          const failingOutput = crossFileEnrichment
                            ? `${failingOutputBase}\n\n${crossFileEnrichment.enrichmentText}`.trim()
                            : failingOutputBase;
                          const filesForDiagnosis =
                            crossFileEnrichment &&
                            crossFileEnrichment.siblings.length > 0
                              ? [
                                  ...new Set([
                                    ...(crossFileEnrichment.stuckPath
                                      ? [crossFileEnrichment.stuckPath]
                                      : []),
                                    ...crossFileEnrichment.siblings,
                                    ...workspaceFiles,
                                  ]),
                                ].slice(0, 40)
                              : workspaceFiles;
                          const diagnosis = await runCleanContextDiagnosis(
                            {
                              taskPrompt: options.userPrompt,
                              revertedDiffSummary:
                                action.revertedDiffSummary ?? "",
                              restoredPaths,
                              failingOutput,
                              workspaceFiles: filesForDiagnosis,
                              ...(options.signal
                                ? { signal: options.signal }
                                : {}),
                            },
                            {
                              model: options.model,
                              ...(rollbackDiagnosis.diagnose
                                ? { diagnose: rollbackDiagnosis.diagnose }
                                : {}),
                              ...(rollbackDiagnosis.timeoutMs !== undefined
                                ? { timeoutMs: rollbackDiagnosis.timeoutMs }
                                : {}),
                            },
                          );
                          if (diagnosis.used && diagnosis.diagnosisText) {
                            diagnosisText = diagnosis.diagnosisText;
                            rollbackDiagnosisUsed = true;
                          }
                        } catch {
                          // Diagnostician must never crash the main loop.
                        }
                      }

                      // V29 Track B: true post-rollback history pruning —
                      // drop reverted dead-end turns so the model is not
                      // attention-anchored to failed lock.ts edits / test
                      // spam. Keep messages[0]/messages[1] byte-identical
                      // for KV-cache; replace the rest with ONE pivot brief.
                      // V30: always preserve the compact Attempt & Diff Ledger.
                      rollbackUserMessage = buildPostRollbackPivotBrief({
                        restoredPaths,
                        backend: rollbackBackend,
                        editFailCycles: action.editFailCycles,
                        deadEndBreakerTriggers: action.deadEndBreakerTriggers,
                        baseFreshStartMessage: rollbackUserMessage,
                        ...(action.failureSignature
                          ? { failureSignature: action.failureSignature }
                          : {}),
                        ...(diagnosisText
                          ? { diagnosisText }
                          : {}),
                      });
                      if (attemptLedger) {
                        rollbackUserMessage =
                          `${rollbackUserMessage}\n\n${attemptLedger}`;
                      }

                      messages = pruneRevertedTurnsOnRollback(
                        messages,
                        rollbackUserMessage,
                      );
                      // Pivot is already messages[2] — do not also append via
                      // pendingDeadEndHint on the next turn.
                      pendingDeadEndHint = null;

                      trajectory.emit({
                        kind: "stuck_loop",
                        intervention: {
                          kind: "reflect",
                          reason: "repeated_failure",
                          fingerprint: `dead_end_rollback:${rollbackBackend}:${action.result.treeSha.slice(0, 12)}`,
                          consecutiveCount: deadEndRollbacks,
                          systemMessage: rollbackUserMessage,
                        },
                        turn,
                        timestamp: nowIso(),
                      });
                    }
                  }
                }
              }

              if (durability.stuckLoop) {
                const schemaFailure = isSchemaValidationToolFailure({
                  content: result.content,
                  data: result.data ?? null,
                });
                const intervention = durability.stuckLoop.observe({
                  turn,
                  toolName: result.toolName,
                  arguments: call?.arguments ?? {},
                  ok: result.ok,
                  content: result.content,
                  ...(result.isError ? { isError: true } : {}),
                  ...(result.verification?.ok === true
                    ? { testProgress: true }
                    : {}),
                  ...(result.fileDiffs && result.fileDiffs.length > 0
                    ? {
                        modifiedFiles: result.fileDiffs.map((d) => d.path),
                      }
                    : {}),
                  ...(schemaFailure ? { schemaValidationError: true } : {}),
                });
                // X8-A: green test/build or any successful real tool call clears
                // the breaker streak so transient schema framing cannot poison
                // a later recovered run into stuck_loop halt.
                if (
                  !schemaFailure &&
                  result.ok &&
                  !result.isError &&
                  (result.verification?.ok === true ||
                    looksLikeVerificationCommand(
                      typeof call?.arguments?.command === "string"
                        ? call.arguments.command
                        : "",
                    ))
                ) {
                  durability.stuckLoop.reset();
                }
                if (intervention.kind !== "none") {
                  trajectory.emit({
                    kind: "stuck_loop",
                    intervention,
                    turn,
                    timestamp: nowIso(),
                  });
                }
                if (intervention.kind === "reflect" && intervention.systemMessage) {
                  pendingStuckHint = intervention.systemMessage;
                }
                if (intervention.kind === "halt") {
                  haltStuckLoop = true;
                  if (intervention.diagnosticReport) {
                    durabilityMeta.stuckLoopReport =
                      intervention.diagnosticReport;
                  }
                  status = "failed";
                  stopReason = "stuck_loop";
                  error =
                    intervention.diagnosticReport?.summary ??
                    "Stuck-loop breaker halted the run";
                  finalOutput = error;
                }
              }
            }
          }
        }

        if (turnToolResults.length > 0) {
          observeToolResultsForDiscipline(disciplineState, turnToolResults);
          for (const result of turnToolResults) {
            if (!result.ok) continue;
            if (
              (result.fileDiffs && result.fileDiffs.length > 0) ||
              isWorkspaceEditToolName(result.toolName)
            ) {
              workspaceMutated = true;
              if (result.fileDiffs && result.fileDiffs.length > 0) {
                observeEditPathsForZeroDiffGate(
                  zeroDiffState,
                  result.fileDiffs.map((d) => d.path),
                );
              } else if (
                typeof result.data?.path === "string" &&
                result.data.path.trim()
              ) {
                observeEditPathsForZeroDiffGate(zeroDiffState, [
                  result.data.path,
                ]);
              }
            } else if (result.toolName === "bash") {
              // bash may mutate via sed/heredoc without fileDiffs — check
              // git porcelain OR non-git mtime/size fingerprint (V12-2).
              if (
                workspaceHasChangesSince(
                  options.workspaceRoot,
                  workspaceBaseline,
                )
              ) {
                workspaceMutated = true;
                observeBashMutationForZeroDiffGate(zeroDiffState);
                completionGuard?.observeSourceEdit([]);
              }
              // X10-A: reconcile bash-written paths into editedFiles so
              // requirement coverage / post-green coverage checks see them.
              const mutatedFiles = Array.isArray(result.data?.mutatedFiles)
                ? (result.data.mutatedFiles as string[])
                : [];
              reconcileEditedFilesFromGit({
                workspaceRoot: options.workspaceRoot,
                editedFiles: zeroDiffState.filesEdited,
                extraPaths: mutatedFiles,
              });
              if (mutatedFiles.length > 0 || result.data?.bashEditDetected) {
                // Only count mutations on turns AFTER the green latch so a
                // same-turn edit→verify sequence cannot false-positive.
                if (
                  postGreenEnabled &&
                  postGreenGuard.latchedAtTurn !== null &&
                  turn > postGreenGuard.latchedAtTurn
                ) {
                  observePostGreenEdit(postGreenGuard);
                }
                if (
                  includeBuiltins &&
                  lastGreenRecovery.hasPassedVerification &&
                  lastGreenRecovery.lastGreenTurn !== null &&
                  turn > lastGreenRecovery.lastGreenTurn
                ) {
                  observeDirtiedAfterGreen(lastGreenRecovery);
                }
              }
            }
          }

          // X10-A: after any source edit tool on a later turn, mark post-green.
          if (
            postGreenEnabled &&
            postGreenGuard.latchedAtTurn !== null &&
            turn > postGreenGuard.latchedAtTurn
          ) {
            for (const result of turnToolResults) {
              if (!result.ok) continue;
              if (
                (result.fileDiffs && result.fileDiffs.length > 0) ||
                isWorkspaceEditToolName(result.toolName)
              ) {
                observePostGreenEdit(postGreenGuard);
              }
            }
          }

          // X14: mark workspace dirtied after last-green for terminal restore.
          if (
            includeBuiltins &&
            lastGreenRecovery.hasPassedVerification &&
            lastGreenRecovery.lastGreenTurn !== null &&
            turn > lastGreenRecovery.lastGreenTurn
          ) {
            for (const result of turnToolResults) {
              if (!result.ok) continue;
              if (
                (result.fileDiffs && result.fileDiffs.length > 0) ||
                isWorkspaceEditToolName(result.toolName) ||
                (Array.isArray(result.data?.mutatedFiles) &&
                  (result.data.mutatedFiles as string[]).length > 0)
              ) {
                observeDirtiedAfterGreen(lastGreenRecovery);
                break;
              }
            }
          }

          // Emit post-green steering when a latched-green run regresses /
          // hangs after further tinkering; optionally restore last green.
          // Regressions/hangs may land on the same turn as the latch (e.g.
          // green then a hung re-run), so this stays outside the turn>latch
          // edit gate above.
          if (postGreenEnabled && !pendingPostGreenHint) {
            const verdict = evaluatePostGreenStopGuard({
              state: postGreenGuard,
              ...(postGreenMaxWarnings !== undefined
                ? { maxWarnings: postGreenMaxWarnings }
                : {}),
            });
            if (verdict) {
              let restored = false;
              if (verdict.shouldRestore) {
                restored = await maybeRestoreLastGreenSnapshot({
                  state: postGreenGuard,
                  workspaceRoot: options.workspaceRoot,
                  restoreSnapshot: restoreLastGreen,
                });
              }
              pendingPostGreenHint = verdict.message;
              trajectory.emit(
                postGreenStopGuardEvent({
                  turn,
                  timestamp: nowIso(),
                  warningIndex: postGreenGuard.warningsTriggered,
                  restored,
                }),
              );
            }
          }

          // X11-A: optional dependency-signature hint on import/property errors.
          // Trailing user only — never mutates the frozen system prefix.
          if (
            onImportOrSymbolDiagnostic &&
            !pendingImportSymbolHint &&
            importSymbolDiagnosticHints < IMPORT_SYMBOL_DIAG_HINT_LIMIT
          ) {
            for (const result of turnToolResults) {
              if (importSymbolDiagnosticHints >= IMPORT_SYMBOL_DIAG_HINT_LIMIT) {
                break;
              }
              const toolLower = result.toolName.toLowerCase();
              if (
                toolLower !== "edit_file" &&
                toolLower !== "write_file" &&
                toolLower !== "edit_file_patch" &&
                toolLower !== "edit_patch"
              ) {
                continue;
              }
              const diags = extractImportOrSymbolDiagnostics({
                content: result.content,
                data: result.data,
              });
              if (diags.length === 0) continue;
              const pathGuess =
                typeof result.data === "object" &&
                result.data &&
                typeof (result.data as { path?: unknown }).path === "string"
                  ? (result.data as { path: string }).path
                  : undefined;
              const diagnosticMessage = diags.slice(0, 4).join("\n");
              try {
                const hint = await onImportOrSymbolDiagnostic({
                  workspaceRoot: options.workspaceRoot,
                  ...(pathGuess ? { path: pathGuess } : {}),
                  diagnosticMessage,
                  turn,
                });
                const trimmed = typeof hint === "string" ? hint.trim() : "";
                if (!trimmed) continue;
                importSymbolDiagnosticHints += 1;
                const marked = trimmed.includes(IMPORT_SYMBOL_DIAG_HINT_MARKER)
                  ? trimmed
                  : `${IMPORT_SYMBOL_DIAG_HINT_MARKER}\n${trimmed}`;
                pendingImportSymbolHint = marked.slice(0, 2_400);
                trajectory.emit(
                  formatImportSymbolDiagEvent({
                    turn,
                    timestamp: nowIso(),
                    hintIndex: importSymbolDiagnosticHints,
                    ...(pathGuess ? { path: pathGuess } : {}),
                  }),
                );
                break;
              } catch {
                // Hook failures never crash the loop.
              }
            }
          }

          // X14 / X14.1: built-in TS2307 / TS2552 missing-types pivot on
          // edit diagnostics AND bash/tsc stdout+stderr.
          if (includeBuiltins && !pendingMissingTypesHint) {
            for (const result of turnToolResults) {
              const toolLower = result.toolName.toLowerCase();
              if (
                toolLower !== "edit_file" &&
                toolLower !== "write_file" &&
                toolLower !== "edit_file_patch" &&
                toolLower !== "edit_patch" &&
                toolLower !== "bash" &&
                toolLower !== "run_shell"
              ) {
                continue;
              }
              const diagText = collectMissingTypesDiagnosticText({
                content: result.content,
                data: result.data ?? null,
                verification: result.verification ?? null,
              });
              const pivot = evaluateMissingTypesPivot({
                state: missingTypesPivot,
                diagnosticText: diagText,
              });
              if (pivot) {
                pendingMissingTypesHint = pivot.message;
                trajectory.emit(
                  missingTypesPivotEvent({
                    turn,
                    timestamp: nowIso(),
                    code: pivot.hit.code,
                    target: pivot.hit.target,
                    pivotIndex: missingTypesPivot.pivotsInjected,
                  }),
                );
                break;
              }
            }
          }

          // X2-A: drain live steering after tool calls (urgent first) into a
          // trailing user message for the next turn — never mutates the prefix.
          if (x2TimeMachine.steering && x2TimeMachine.steering.size() > 0) {
            const drained = x2TimeMachine.steering.drainForNextStep();
            if (drained.directives.length > 0) {
              x2Adoption.steeringInjections += drained.directives.length;
              pendingSteeringHint = drained.directives.join("\n");
            }
          }

          // X4-A: mid-run diagnostic pivot after consecutive failing test/check
          // bash (or late-run still-red with no new green checkpoint). Cap 2×.
          // X6-A: enrich with lazy SymbolGraph impacted siblings when available.
          if (
            !pendingMidRunPivotHint &&
            shouldInjectMidRunDiagnosticPivot({
              state: midRunPivotState,
              turn,
            })
          ) {
            let pivot = buildMidRunDiagnosticPivotMessage({
              state: midRunPivotState,
              workspaceRoot: options.workspaceRoot,
            });
            if (capabilityRuntime) {
              const failingFile =
                editOscillationState?.tunnelPath ??
                [...(routeSignals?.touchedSourceFiles ?? [])].at(-1) ??
                "src/";
              const impacted = lazyGetImpactedSymbolsContext({
                runtime: capabilityRuntime,
                failingFile,
                maxTokens: 150,
              });
              pivot = appendSymbolGraphToPivot(pivot, impacted);
            }
            pendingMidRunPivotHint = pivot;
          }

          // X14.1: cross-file tunnel-vision pivot when ≥3 edits concentrate on
          // one file while ≥2 verifications stay unimproved (cap 2).
          if (
            includeBuiltins &&
            !pendingCrossFileTunnelHint &&
            !pendingOscillationHint
          ) {
            const tunnelPivot = evaluateCrossFileTunnelPivot({
              state: crossFileTunnelPivot,
              workspaceRoot: options.workspaceRoot,
            });
            if (tunnelPivot) {
              pendingCrossFileTunnelHint = tunnelPivot.message;
              trajectory.emit(
                crossFileTunnelPivotEvent({
                  turn,
                  timestamp: nowIso(),
                  stuckPath: tunnelPivot.stuckPath,
                  pivotIndex: crossFileTunnelPivot.pivotsInjected,
                  siblings: tunnelPivot.siblings,
                }),
              );
            }
          }

          // X14: mid-loop coverage-gap nudge when pressure signals fire AND
          // prompt-referenced existing files remain untouched (cap 2).
          if (
            includeBuiltins &&
            !pendingMidLoopCoverageHint &&
            !pendingRequirementCoverageHint
          ) {
            const pressureSignal =
              Boolean(pendingDeadEndHint) ||
              Boolean(pendingMidRunPivotHint) ||
              midRunPivotState.consecutiveFailingVerificationTurns >= 4 ||
              deadEndBreakerTriggers >= 1 ||
              (editOscillationState?.oscillationBlocks ?? 0) >= 1;
            if (pressureSignal) {
              reconcileEditedFilesFromGit({
                workspaceRoot: options.workspaceRoot,
                editedFiles: zeroDiffState.filesEdited,
              });
              const coverageNudge = evaluateMidLoopCoverageNudge({
                userPrompt: options.userPrompt,
                workspaceRoot: options.workspaceRoot,
                state: midLoopCoverageNudge,
                editedFiles: zeroDiffState.filesEdited,
                pressureSignal: true,
                recentFailingOutput:
                  midRunPivotState.lastFailingOutput ||
                  hypothesisPivotState.lastFailingOutput ||
                  "",
                isCodingTask: includeBuiltins,
              });
              if (coverageNudge) {
                pendingMidLoopCoverageHint = coverageNudge.message;
                trajectory.emit(
                  midLoopCoverageNudgeEvent({
                    turn,
                    timestamp: nowIso(),
                    nudgeIndex: midLoopCoverageNudge.nudgesTriggered,
                    missing: coverageNudge.missing,
                  }),
                );
              }
            }
          }

          // X8-A: Hang-to-Critic — after testHangKills≥1 and ≥2 consecutive
          // non-mutating bash probes with no source edit, escalate immediately
          // (bypasses turn-floor / oscillation thresholds). Shared once-per-run
          // critic budget; never mutates the system prompt prefix.
          if (
            cleanContextCriticOpt.enabled &&
            !pendingCleanContextCriticHint &&
            shouldEscalateHangToCleanContextCritic({
              state: hangToCriticState,
              cleanContextCriticUsed: cleanContextCriticState.used,
            })
          ) {
            const failingFile =
              hangToCriticState.modifiedSourceFiles.at(-1) ??
              editOscillationState?.tunnelPath ??
              [...(routeSignals?.touchedSourceFiles ?? [])].at(-1) ??
              trajectory.fileDiffs.at(-1)?.path ??
              "src/";
            const source = readFailingSourceSlice({
              workspaceRoot: options.workspaceRoot,
              relativePath: failingFile,
            });
            const criticResult = await runCleanContextMidRunCritic(
              {
                failingAssertionOutput: buildHangCriticFailingOutput(
                  hangToCriticState,
                ),
                sourceFilePath: source.path || failingFile,
                sourceSlice: source.slice,
                antiPatterns: buildHangAntiPatterns(hangToCriticState),
                hangContext: {
                  hungCommand: hangToCriticState.lastHangCommand,
                  hangExcerpt: hangToCriticState.lastHangExcerpt,
                  modifiedFiles: hangToCriticState.modifiedSourceFiles,
                },
                ...(options.signal ? { signal: options.signal } : {}),
              },
              {
                model: options.model,
                ...(cleanContextCriticOpt.critic
                  ? { critic: cleanContextCriticOpt.critic }
                  : {}),
                ...(cleanContextCriticOpt.timeoutMs !== undefined
                  ? { timeoutMs: cleanContextCriticOpt.timeoutMs }
                  : {}),
              },
            );
            const injection = commitCleanContextCriticInjection({
              state: cleanContextCriticState,
              result: criticResult,
            });
            markHangCriticFired(hangToCriticState);
            if (injection) {
              pendingCleanContextCriticHint = injection;
            }
          }

          // X7-A: Clean-Context Mid-Run Root-Cause Critic — at most once when
          // oscillation/breaker pressure is high, turn ≥ 12, and tests still
          // fail. Separate LLM call with ZERO bloated turn history.
          if (
            cleanContextCriticOpt.enabled &&
            !pendingCleanContextCriticHint &&
            shouldRunCleanContextMidRunCritic({
              state: cleanContextCriticState,
              turn,
              oscillationBlocks: editOscillationState?.oscillationBlocks ?? 0,
              deadEndBreakerTriggers,
              testsFailing:
                editOscillationState?.testsFailing === true ||
                midRunPivotState.lastFailingOutput.length > 0,
              ...(cleanContextCriticOpt.turnFloor !== undefined
                ? { turnFloor: cleanContextCriticOpt.turnFloor }
                : {}),
              ...(cleanContextCriticOpt.oscillationThreshold !== undefined
                ? {
                    oscillationThreshold:
                      cleanContextCriticOpt.oscillationThreshold,
                  }
                : {}),
              ...(cleanContextCriticOpt.breakerThreshold !== undefined
                ? {
                    breakerThreshold: cleanContextCriticOpt.breakerThreshold,
                  }
                : {}),
            })
          ) {
            const failingFile =
              editOscillationState?.tunnelPath ??
              [...(routeSignals?.touchedSourceFiles ?? [])].at(-1) ??
              trajectory.fileDiffs.at(-1)?.path ??
              "src/";
            const source = readFailingSourceSlice({
              workspaceRoot: options.workspaceRoot,
              relativePath: failingFile,
            });
            // X14.1: when oscillation / rollback pressure coincides with
            // single-file tunnel vision, feed assertion diff + siblings.
            const crossFileEnrichment = buildCrossFileCriticEnrichment({
              state: crossFileTunnelPivot,
              workspaceRoot: options.workspaceRoot,
            });
            const antiPatterns = [
              editOscillationState && editOscillationState.oscillationBlocks > 0
                ? `Oscillation breaker fired ${editOscillationState.oscillationBlocks}× on ${editOscillationState.tunnelPath ?? failingFile}.`
                : "",
              deadEndBreakerTriggers > 0
                ? `Dead-end breaker triggered ${deadEndBreakerTriggers}× without a lasting green.`
                : "",
              crossFileEnrichment
                ? crossFileEnrichment.enrichmentText.slice(0, 220)
                : midRunPivotState.lastFailingOutput
                  ? `Still failing: ${midRunPivotState.lastFailingOutput.slice(0, 160)}`
                  : `Repeated edits around ${failingFile} without resolving the invariant.`,
            ].filter(Boolean);
            const failingAssertionOutput = crossFileEnrichment
              ? [
                  midRunPivotState.lastFailingOutput ||
                    crossFileTunnelPivot.lastFailingOutput ||
                    "tests still failing after many turns",
                  crossFileEnrichment.enrichmentText,
                ]
                  .filter(Boolean)
                  .join("\n")
              : midRunPivotState.lastFailingOutput ||
                "tests still failing after many turns";
            const criticResult = await runCleanContextMidRunCritic(
              {
                failingAssertionOutput,
                sourceFilePath: source.path || failingFile,
                sourceSlice: source.slice,
                antiPatterns,
                ...(options.signal ? { signal: options.signal } : {}),
              },
              {
                model: options.model,
                ...(cleanContextCriticOpt.critic
                  ? { critic: cleanContextCriticOpt.critic }
                  : {}),
                ...(cleanContextCriticOpt.timeoutMs !== undefined
                  ? { timeoutMs: cleanContextCriticOpt.timeoutMs }
                  : {}),
              },
            );
            const injection = commitCleanContextCriticInjection({
              state: cleanContextCriticState,
              result: criticResult,
            });
            if (injection) {
              pendingCleanContextCriticHint = injection;
            }
          }
        }

        previousToolNames = toolCalls.map((call) => call.name);

        const turnCompletedAt = nowIso();
        const turnRecord: AgentToolLoopTurnRecord = {
          turn,
          startedAt: turnStartedAt,
          completedAt: turnCompletedAt,
          latencyMs: Date.now() - turnStartedMs,
          assistantOutput: finalOutput,
          ...(modelResponse.finishReason
            ? { finishReason: modelResponse.finishReason }
            : {}),
          ...(modelResponse.usage ? { usage: modelResponse.usage } : {}),
          toolCalls: turnToolResults,
          fileDiffs: turnDiffs,
          verifications: turnVerifications,
          ...(tieringRuntime ? { phase: turnPhase } : {}),
          ...(selectionMeta?.modelId
            ? { modelId: selectionMeta.modelId }
            : {}),
        };
        trajectory.recordTurn(turnRecord);
        trajectory.emit({
          kind: "turn_completed",
          turn,
          timestamp: turnCompletedAt,
          latencyMs: turnRecord.latencyMs,
          ...(modelResponse.finishReason
            ? { finishReason: modelResponse.finishReason }
            : {}),
        });
        emitRunEvent({
          type: "step_completed",
          step: {
            id: `turn_${turn}`,
            label: `AgentToolLoop turn ${turn}`,
            kind: toolCalls.length > 0 ? "inspect_files" : "plan",
            status: haltStuckLoop ? "error" : "complete",
            relatedNodeIds: [],
            relatedFiles: turnDiffs.map((diff) => diff.path),
            outputSummary: finalOutput.slice(0, 500),
          },
        });

        if (
          status === "budget_exhausted" &&
          (runBudgetGuard || x2CacheBudget?.budget)
        ) {
          // Hard-stop after recording the turn that crossed the budget.
          break;
        }

        if (compactionHook && compactionState) {
          const modifiedFiles = turnDiffs.map((diff) => diff.path);
          compactionState = appendTurnToCompactionState(compactionState, {
            turn,
            assistantOutput: finalOutput,
            toolResults: turnToolResults.map((result) => ({
              toolName: result.toolName,
              content: result.content,
              ...(result.isError || !result.ok ? { isError: true } : {}),
              ...(result.fileDiffs && result.fileDiffs.length > 0
                ? { modifiedFiles: result.fileDiffs.map((d) => d.path) }
                : {}),
            })),
            ...(modifiedFiles.length > 0 ? { modifiedFiles } : {}),
            ...(planningMachine
              ? { taskPlan: planningMachine.getPlan() }
              : {}),
          });

          const shouldCompact =
            forceCompactOnce ||
            compactionHook.engine.needsCompaction(compactionState);
          if (shouldCompact) {
            forceCompactOnce = false;
            const estimateBefore = compactionHook.engine.estimate(compactionState);
            const compactResult = await compactionHook.engine.compact(
              compactionState,
              {
                ...(hooks.compaction.offline !== undefined
                  ? { offline: hooks.compaction.offline }
                  : { offline: true }),
              },
            );
            if (compactResult.compacted && compactResult.summary) {
              compactionState = compactResult.nextState;
              messages = applyCompactionToMessages({
                systemPrompt: effectiveSystemPrompt,
                userPrompt: options.userPrompt,
                previousMessages: messages,
                nextState: compactionState,
              });
              trajectory.emit({
                kind: "compaction",
                compacted: true,
                reason: compactResult.reason,
                turn,
                timestamp: nowIso(),
                goal: compactResult.summary.goal,
                modifiedFiles: [...compactResult.summary.modifiedFiles],
                tokenEstimateBefore: estimateBefore.totalTokens,
                tokenEstimateAfter: compactResult.tokenEstimate.totalTokens,
                generation: compactResult.summary.generation,
              });
            } else {
              trajectory.emit({
                kind: "compaction",
                compacted: false,
                reason: compactResult.reason,
                turn,
                timestamp: nowIso(),
                goal: compactionState.goal,
              });
            }
          }
        }

        if (durability.checkpointStore) {
          const usage = trajectory.usageSnapshot();
          const gitAnchor = durabilityMeta.gitSnapshot
            ? {
                headSha: durabilityMeta.gitSnapshot.headAtCapture,
                stashRef: durabilityMeta.gitSnapshot.id,
              }
            : undefined;
          const stepRecord = appendCheckpointStep({
            store: durability.checkpointStore,
            step: durability.nextStep,
            messages,
            toolCalls,
            toolResults: turnToolResults,
            tokenUsage: usage,
            workspaceRoot: options.workspaceRoot,
            priorCompletedSideEffectIds: [
              ...durability.completedSideEffectIds,
            ].filter((id) => !stepSideEffectIds.includes(id)),
            ...(stepSideEffectIds.length > 0
              ? { completedSideEffectIds: stepSideEffectIds }
              : {}),
            ...(planningMachine
              ? { taskPlan: planningMachine.getPlan() }
              : {}),
            ...(compactionState?.priorSummaries &&
            compactionState.priorSummaries.length > 0
              ? {
                  compactionSummary:
                    compactionState.priorSummaries[
                      compactionState.priorSummaries.length - 1
                    ],
                }
              : {}),
            ...(gitAnchor ? { gitAnchor } : {}),
            status: haltStuckLoop ? "failed" : "running",
            ...(haltStuckLoop ? { stopReason: "stuck_loop" } : {}),
            meta: {
              turn,
              finishReason: modelResponse.finishReason,
            },
          });
          durabilityMeta.checkpointLastStep = stepRecord.step;
          durability.nextStep = stepRecord.step + 1;
          trajectory.emit({
            kind: "checkpoint",
            step: stepRecord.step,
            turn,
            timestamp: nowIso(),
            completedSideEffectIds: stepSideEffectIds,
          });
        }

        if (haltStuckLoop) {
          break;
        }

        if (toolCalls.length === 0) {
          // V8-2: hard post-edit DiffVerifier gate (deterministic tsc/tests +
          // optional clean-context critic). Takes precedence over the soft
          // pre-finish nudge when armed and edits were made — catches the
          // "node --test passed but tsc failed" confirmation-bias miss.
          // V11-1: also treat git-dirty / edit-tool / fileDiff workspace
          // mutations as "edited" so bash-only edits still arm the gate.
          if (
            !workspaceMutated &&
            (trajectory.fileDiffs.length > 0 ||
              workspaceHasChangesSince(
                options.workspaceRoot,
                workspaceBaseline,
              ))
          ) {
            workspaceMutated = true;
          }
          if (
            shouldRunPostEditVerifier({
              enabled: postEditVerifier.enabled,
              editCount: disciplineState.editCount,
              workspaceChanged: workspaceMutated,
              repairRoundsUsed: postEditState.repairRoundsUsed,
              maxRepairRounds: postEditVerifier.maxRepairRounds,
              turn,
              maxTurns,
              toolCallCount: toolCalls.length,
            })
          ) {
            const fallbackDiffs = trajectory.fileDiffs.map((d) => ({
              path: d.path,
              diff: d.diff,
            }));
            const runVerification =
              postEditVerifier.runVerification ?? runWorkspaceVerification;
            const mergedExtraBinDirs = [
              ...(options.extraReadOnlyBinDirs ?? []),
              ...(postEditVerifier.extraReadOnlyBinDirs ?? []),
            ];
            const report = await runVerification({
              workspaceRoot: options.workspaceRoot,
              fallbackDiffs,
              typecheck: postEditVerifier.typecheck,
              runTests: postEditVerifier.runTests,
              ...(postEditVerifier.testCommand
                ? { testCommand: postEditVerifier.testCommand }
                : {}),
              ...(postEditVerifier.tscBinPath
                ? { tscBinPath: postEditVerifier.tscBinPath }
                : {}),
              ...(mergedExtraBinDirs.length > 0
                ? { extraReadOnlyBinDirs: mergedExtraBinDirs }
                : {}),
              timeoutMs: postEditVerifier.timeoutMs,
              ...(options.signal ? { signal: options.signal } : {}),
            });
            postEditVerifierRan = true;
            lastDiffTestsSkipped = report.testsSkipped === true;

            trajectory.emit({
              kind: "post_edit_verifier",
              phase: "deterministic",
              turn,
              repairRound: postEditState.repairRoundsUsed,
              maxRepairRounds: postEditVerifier.maxRepairRounds,
              timestamp: nowIso(),
              passed: report.passed,
              summary: formatVerificationReportSummary(report),
              report,
            });

            let repairInstructions: string[] | undefined;
            let repairPrompt: string | undefined;

            if (!report.passed) {
              // V23: DiffVerifier failure → escalate repair turn(s) to flagship.
              // V27.1: clear green — DiffVerifier red must never conclude.
              deadEndBreaker?.observeVerificationFailed();
              deadEndRollback?.observeVerificationOrBash({
                ok: false,
                content: formatVerificationReportSummary(report),
                isCanonicalTest: true,
              });
              errorsOrRetries += 1;
              syncRouteSignals(routeSignals, {
                diffVerifierFailures: (routeSignals?.diffVerifierFailures ?? 0) + 1,
                errorsOrRetries,
              });
              repairPrompt = buildDeterministicRepairPrompt(report);
              repairInstructions = [
                ...report.typecheckErrors.map(
                  (e) =>
                    `${e.path}:${e.line}:${e.column}${e.code ? ` ${e.code}` : ""}: ${e.message}`,
                ),
                ...report.testFailures.map(
                  (f) =>
                    `${f.path ?? f.name ?? "test"}${f.line ? `:${f.line}` : ""}: ${f.message}`,
                ),
              ];
            } else if (postEditVerifier.cleanContextCritic) {
              const reviewDiff =
                postEditVerifier.reviewDiff ??
                ((input) => {
                  const criticModel =
                    postEditVerifier.criticModel ?? options.model;
                  const verifier = cleanContextDiffVerifierFromRouter({
                    model: criticModel,
                    ...(tieringRuntime?.router
                      ? { router: tieringRuntime.router }
                      : {}),
                    ...(postEditVerifier.resolveCriticModel
                      ? {
                          resolveModel: postEditVerifier.resolveCriticModel,
                        }
                      : {}),
                  });
                  return verifier.review(input);
                });

              const critic = await reviewDiff({
                taskRequirements: options.userPrompt,
                diffSummary: report.diffSummary,
                report,
                ...(options.signal ? { signal: options.signal } : {}),
              });

              trajectory.emit({
                kind: "post_edit_verifier",
                phase: "clean_context",
                turn,
                repairRound: postEditState.repairRoundsUsed,
                maxRepairRounds: postEditVerifier.maxRepairRounds,
                timestamp: nowIso(),
                passed: critic.verdict === "approve",
                verdict: critic.verdict,
                repairInstructions: critic.repairInstructions,
                critic,
              });

              if (critic.verdict === "needs_repair") {
                repairPrompt = buildCleanContextRepairPrompt(critic);
                repairInstructions = critic.repairInstructions;
              }
            }

            if (
              repairPrompt &&
              canInjectPostEditRepair({
                repairRoundsUsed: postEditState.repairRoundsUsed,
                maxRepairRounds: postEditVerifier.maxRepairRounds,
                turn,
                maxTurns,
              })
            ) {
              pendingPostEditRepairHint = repairPrompt;
              postEditState.repairRoundsUsed += 1;
              // Soft nudge already covered by the hard gate this cycle.
              markPreFinishVerificationInjected(disciplineState);
              // V15-1: reserve finish/repair grace so budget cannot abort repair.
              armFinishRepairGrace(
                finishRepairGrace,
                "post_edit_verifier_repair",
              );
              trajectory.emit({
                kind: "post_edit_verifier",
                phase: "repair_injected",
                turn,
                repairRound: postEditState.repairRoundsUsed,
                maxRepairRounds: postEditVerifier.maxRepairRounds,
                timestamp: nowIso(),
                passed: false,
                ...(repairInstructions
                  ? { repairInstructions }
                  : {}),
                summary: repairPrompt.slice(0, 400),
              });
              continue;
            }

            if (!repairPrompt) {
              const behavioralIncomplete =
                report.behavioralIncomplete === true;
              lastVerifierBehavioralIncomplete = behavioralIncomplete;
              if (!behavioralIncomplete) {
                lastVerificationPassTurn = turn;
              }
              // V27.1: DiffVerifier green latch only when real tests ran
              // (`testsSkipped === false`). Syntax-only / skipped-test passes
              // must not set lastVerificationPassed.
              if (report.passed && report.testsSkipped !== true) {
                deadEndBreaker?.observeVerificationPassed();
                // X3-A: DiffVerifier with real tests → immutable Golden Checkpoint.
                lockImmutableGoldenCheckpoint(
                  deadEndRollback,
                  options.workspaceRoot,
                );
                deadEndRollback?.observeVerificationOrBash({
                  ok: true,
                  isCanonicalTest: true,
                });
              }
              trajectory.emit({
                kind: "post_edit_verifier",
                phase: "approved",
                turn,
                repairRound: postEditState.repairRoundsUsed,
                maxRepairRounds: postEditVerifier.maxRepairRounds,
                timestamp: nowIso(),
                passed: true,
                summary: formatVerificationReportSummary(report),
              });
              // V20: syntax-only DiffVerifier pass is not full behavioral
              // verification — fall through to the bounded nudge below.
              if (
                behavioralIncomplete &&
                !finalEditVerifyNudgeUsed &&
                turn < maxTurns
              ) {
                finalEditVerifyNudgeUsed = true;
                behavioralNudges += 1;
                pendingFinalEditVerifyHint = BEHAVIORAL_RUNTIME_VERIFY_NUDGE;
                armFinishRepairGrace(
                  finishRepairGrace,
                  "post_edit_verifier_repair",
                );
                continue;
              }

              // V21 Path #4: Independent Clean-Context SPEC/Contract Verifier.
              // Only when DiffVerifier had no automated test suite — 0 cost on
              // large-repo / any workspace where unit tests already ran.
              if (
                shouldRunSpecVerifier({
                  enabled: postEditVerifier.specVerifier,
                  testsSkipped: report.testsSkipped === true,
                  sourceEdited:
                    lastSourceEditTurn > 0 ||
                    workspaceMutated ||
                    disciplineState.editCount > 0,
                  alreadyUsed: specVerifierUsed,
                  turn,
                  maxTurns,
                  toolCallCount: toolCalls.length,
                  deadEndBreakerTriggers,
                })
              ) {
                specVerifierUsed = true;
                const lastVerificationOutput = [
                  formatVerificationReportSummary(report),
                  ...(report.notes ?? []),
                ]
                  .filter(Boolean)
                  .join("\n");
                const specResult = await runSpecVerifier(
                  {
                    taskRequirements: options.userPrompt,
                    diffSummary: report.diffSummary,
                    report,
                    lastVerificationOutput,
                    ...(options.signal ? { signal: options.signal } : {}),
                  },
                  {
                    ...(postEditVerifier.specReviewer
                      ? { specReviewer: postEditVerifier.specReviewer }
                      : {}),
                    // Prefer critic model when provided; else coding model.
                    model:
                      postEditVerifier.criticModel ?? options.model,
                  },
                );
                if (!specResult.skipped) {
                  specVerifierMetrics.checks += 1;
                }
                trajectory.emit({
                  kind: "post_edit_verifier",
                  phase: "spec_contract",
                  turn,
                  repairRound: postEditState.repairRoundsUsed,
                  maxRepairRounds: postEditVerifier.maxRepairRounds,
                  timestamp: nowIso(),
                  passed: specResult.verdict === "pass",
                  summary:
                    specResult.skipped
                      ? "spec verifier skipped (no live reviewer)"
                      : specResult.verdict === "pass"
                        ? "SPEC contract PASS"
                        : `SPEC contract FAIL: ${specResult.violations.join("; ").slice(0, 300)}`,
                  ...(specResult.violations.length > 0
                    ? { repairInstructions: specResult.violations }
                    : {}),
                });
                if (
                  specResult.verdict === "fail" &&
                  !specResult.skipped &&
                  turn < maxTurns
                ) {
                  specVerifierMetrics.catches += 1;
                  specVerifierMetrics.repairs += 1;
                  // V23: SPEC catch → escalate repair turn to flagship.
                  errorsOrRetries += 1;
                  syncRouteSignals(routeSignals, {
                    specVerifierCatch: true,
                    errorsOrRetries,
                  });
                  pendingSpecRepairHint =
                    buildSpecVerifierRepairPrompt(specResult);
                  armFinishRepairGrace(
                    finishRepairGrace,
                    "post_edit_verifier_repair",
                  );
                  trajectory.emit({
                    kind: "post_edit_verifier",
                    phase: "repair_injected",
                    turn,
                    repairRound: postEditState.repairRoundsUsed,
                    maxRepairRounds: postEditVerifier.maxRepairRounds,
                    timestamp: nowIso(),
                    passed: false,
                    repairInstructions: specResult.violations,
                    summary: pendingSpecRepairHint.slice(0, 400),
                  });
                  continue;
                }
              }
            }
            // Repair budget exhausted or no turns left: fall through and stop.
          } else if (
            // V6-3: soft pre-finish verification nudge — one per edit cycle.
            // Skipped when the hard DiffVerifier gate is armed for this stop
            // (it already runs tsc/tests).
            shouldInjectPreFinishVerificationNudge({
              enabled: codingDiscipline.preFinishVerificationNudge,
              state: disciplineState,
              turn,
              maxTurns,
              toolCallCount: toolCalls.length,
            })
          ) {
            pendingDisciplineHint = nudgeMessageFor("pre_finish_verification");
            markPreFinishVerificationInjected(disciplineState);
            trajectory.emit(
              codingDisciplineEvent({
                kind: "pre_finish_verification",
                turn,
                timestamp: nowIso(),
              }),
            );
            // Continue the loop so the model can verify before finishing.
            continue;
          } else if (
            // V19/V20: with DiffVerifier armed, model stopped right after editing
            // runtime source without a full verification pass since that edit —
            // nudge once (trailing user). Also covers HTTP/SSE server edits
            // that only got node --check (behavioralIncomplete).
            postEditVerifier.enabled &&
            !finalEditVerifyNudgeUsed &&
            turn < maxTurns &&
            (lastSourceEditTurn > lastVerificationPassTurn ||
              lastVerifierBehavioralIncomplete ||
              (pendingHttpSseBehavioralCheck &&
                lastBehavioralProbeTurn < lastSourceEditTurn))
          ) {
            finalEditVerifyNudgeUsed = true;
            pendingFinalEditVerifyHint =
              lastVerifierBehavioralIncomplete || pendingHttpSseBehavioralCheck
                ? BEHAVIORAL_RUNTIME_VERIFY_NUDGE
                : POST_FINAL_EDIT_VERIFY_NUDGE;
            if (
              pendingFinalEditVerifyHint === BEHAVIORAL_RUNTIME_VERIFY_NUDGE
            ) {
              behavioralNudges += 1;
            }
            armFinishRepairGrace(
              finishRepairGrace,
              "post_edit_verifier_repair",
            );
            continue;
          } else if (
            // Path C V14-1: refuse premature zero-edit finish once (max 1 nudge).
            // postEditVerifier never fires without an edit — this catches the
            // incomplete_plan / explore-only exit that V13 A/B exposed.
            shouldInjectZeroDiffFinishNudge({
              enabled: zeroDiffFinishGate,
              state: zeroDiffState,
              turn,
              maxTurns,
              toolCallCount: toolCalls.length,
              workspaceMutated,
              nudgeLimit: ZERO_DIFF_NUDGE_LIMIT,
            })
          ) {
            pendingZeroDiffHint = ZERO_DIFF_FINISH_NUDGE;
            markZeroDiffFinishNudgeInjected(zeroDiffState);
            // V15-1: reserve finish/repair grace so budget cannot abort the nudge.
            armFinishRepairGrace(finishRepairGrace, "zero_diff_finish_gate");
            trajectory.emit(
              zeroDiffFinishGateEvent({
                turn,
                timestamp: nowIso(),
                nudgeIndex: zeroDiffState.nudgesTriggered,
              }),
            );
            continue;
          } else if (
            // V30 Track A: pre-finish completion & dirty-test verification gate
            // (zero-edit / prompt-named untouched / dirty-since-last-test).
            // Hard-capped at 2 rejections per run — never infinite.
            completionGuard &&
            toolCalls.length === 0 &&
            turn < maxTurns
          ) {
            const rejection = completionGuard.evaluatePreFinishGate({
              userPrompt: options.userPrompt,
              workspaceRoot: options.workspaceRoot,
              isCodingTask: includeBuiltins,
            });
            if (rejection) {
              pendingCompletionGuardHint = rejection.message;
              armFinishRepairGrace(
                finishRepairGrace,
                "zero_diff_finish_gate",
              );
              continue;
            }
            // X4-A: also verify prompt-named paths against *actual* git diff
            // (ignores in-memory editedPaths that drift after rollbacks/bash).
            // Only armed alongside the V30 completion guard so read-only /
            // inspect fixtures that opt out stay undisturbed.
            const actualDiffRejection = evaluateActualDiffRequiredPathGate({
              userPrompt: options.userPrompt,
              workspaceRoot: options.workspaceRoot,
              state: actualDiffPathGate,
              isCodingTask: includeBuiltins,
              ...(protectedPaths.length > 0
                ? { protectedPaths }
                : {}),
            });
            if (actualDiffRejection) {
              pendingCompletionGuardHint = actualDiffRejection.message;
              armFinishRepairGrace(
                finishRepairGrace,
                "zero_diff_finish_gate",
              );
              continue;
            }
          }

          // X9-A: Deterministic Pre-Completion Requirement Coverage Gate.
          // Catches incomplete_plan when action-verb deliverables (e.g.
          // "Fix hash/invalidate/cache (and builder wiring)") map to existing
          // files that were never modified — even when tests look green.
          // Capped 1–2 nudges for the same missing set; zero overhead when
          // every required existing file was already touched.
          // X10-A: reconcile bash/git-diff paths into editedFiles first so
          // bash-written required files are tracked accurately.
          if (
            includeBuiltins &&
            toolCalls.length === 0 &&
            turn < maxTurns &&
            !pendingRequirementCoverageHint
          ) {
            reconcileEditedFilesFromGit({
              workspaceRoot: options.workspaceRoot,
              editedFiles: zeroDiffState.filesEdited,
            });
            const coverageGap = evaluateRequirementCoverageGate({
              userPrompt: options.userPrompt,
              workspaceRoot: options.workspaceRoot,
              state: requirementCoverageGate,
              editedFiles: zeroDiffState.filesEdited,
              isCodingTask: includeBuiltins,
            });
            if (coverageGap) {
              pendingRequirementCoverageHint = coverageGap.message;
              armFinishRepairGrace(
                finishRepairGrace,
                "zero_diff_finish_gate",
              );
              trajectory.emit(
                requirementCoverageGateEvent({
                  turn,
                  timestamp: nowIso(),
                  nudgeIndex: requirementCoverageGate.nudgesTriggered,
                  missing: coverageGap.missing,
                }),
              );
              continue;
            }
          }

          // X6-A / X5-C / X7-A: pre-finish RuntimeVerifier — whenever
          // server/SSE/HTTP/proxy entrypoints appear in trajectory OR actual
          // git diff. Always increments runtimeVerifyTriggers when applicable;
          // failure injects ≤200-token diagnostic + one repair turn.
          if (
            capabilityRuntime &&
            !runtimeVerifyRepairUsed &&
            turn < maxTurns
          ) {
            const changedPaths = normalizeChangedPaths([
              ...trajectory.fileDiffs.map((d) => d.path),
              ...(routeSignals?.touchedSourceFiles
                ? [...routeSignals.touchedSourceFiles]
                : []),
              ...(() => {
                try {
                  return listActualWorkspaceDiffPaths(options.workspaceRoot);
                } catch {
                  return [] as string[];
                }
              })(),
            ]);
            const runtimeResult = await lazyVerifyRuntimeIfApplicable({
              runtime: capabilityRuntime,
              changedPaths,
              ...(capabilityBridgeOpt.runtimeVerifyCheck
                ? { check: capabilityBridgeOpt.runtimeVerifyCheck }
                : {}),
              maxDiagnosticTokens: 200,
            });
            if (
              runtimeResult &&
              runtimeResult.applicable &&
              !runtimeResult.skipped &&
              runtimeResult.report &&
              !runtimeResult.report.passed
            ) {
              runtimeVerifyRepairUsed = true;
              const diagnostic =
                runtimeResult.diagnostic.trim() ||
                runtimeResult.report.summary.slice(0, 800);
              pendingRuntimeVerifyHint =
                `[RUNTIME_VERIFY_FAILED] Pre-finish runtime verification failed. ` +
                `Repair the server/SSE/HTTP path, then re-verify before finishing.\n` +
                diagnostic;
              armFinishRepairGrace(
                finishRepairGrace,
                "post_edit_verifier_repair",
              );
              continue;
            }
          }

          stopReason = "completed";
          status = "completed";
          trajectory.emit({
            kind: "budget",
            reason: "completed",
            detail: "Model returned final answer without tool calls",
            timestamp: nowIso(),
          });
          break;
        } else if (
          // V23: Pre-exhaustion / post-breaker SPEC rescue while the model is
          // still emitting tools (stuck toward max_turns). Still capped at 1×.
          postEditVerifier.enabled &&
          postEditVerifier.specVerifier &&
          !specVerifierUsed &&
          lastSourceEditTurn > 0 &&
          turn < maxTurns &&
          (deadEndBreakerTriggers >= 1 ||
            maxTurns - turn <= 4)
        ) {
          const fallbackDiffs = trajectory.fileDiffs.map((d) => ({
            path: d.path,
            diff: d.diff,
          }));
          const runVerification =
            postEditVerifier.runVerification ?? runWorkspaceVerification;
          const mergedExtraBinDirs = [
            ...(options.extraReadOnlyBinDirs ?? []),
            ...(postEditVerifier.extraReadOnlyBinDirs ?? []),
          ];
          let rescueReport: VerificationReport | undefined;
          try {
            rescueReport = await runVerification({
              workspaceRoot: options.workspaceRoot,
              fallbackDiffs,
              typecheck: postEditVerifier.typecheck,
              runTests: postEditVerifier.runTests,
              ...(postEditVerifier.testCommand
                ? { testCommand: postEditVerifier.testCommand }
                : {}),
              ...(postEditVerifier.tscBinPath
                ? { tscBinPath: postEditVerifier.tscBinPath }
                : {}),
              ...(mergedExtraBinDirs.length > 0
                ? { extraReadOnlyBinDirs: mergedExtraBinDirs }
                : {}),
              timeoutMs: postEditVerifier.timeoutMs,
              ...(options.signal ? { signal: options.signal } : {}),
            });
            postEditVerifierRan = true;
            lastDiffTestsSkipped = rescueReport.testsSkipped === true;
            if (!rescueReport.passed) {
              errorsOrRetries += 1;
              syncRouteSignals(routeSignals, {
                diffVerifierFailures:
                  (routeSignals?.diffVerifierFailures ?? 0) + 1,
                errorsOrRetries,
              });
            }
            trajectory.emit({
              kind: "post_edit_verifier",
              phase: "deterministic",
              turn,
              repairRound: postEditState.repairRoundsUsed,
              maxRepairRounds: postEditVerifier.maxRepairRounds,
              timestamp: nowIso(),
              passed: rescueReport.passed,
              summary: formatVerificationReportSummary(rescueReport),
              report: rescueReport,
            });
          } catch {
            // Rescue must never abort the primary loop.
          }

          const testsSkipped =
            rescueReport?.testsSkipped === true ||
            lastDiffTestsSkipped === true;

          if (
            rescueReport &&
            shouldRunSpecVerifier({
              enabled: true,
              testsSkipped,
              sourceEdited: true,
              alreadyUsed: specVerifierUsed,
              turn,
              maxTurns,
              toolCallCount: toolCalls.length,
              deadEndBreakerTriggers,
            })
          ) {
            specVerifierUsed = true;
            const lastVerificationOutput = [
              formatVerificationReportSummary(rescueReport),
              ...(rescueReport.notes ?? []),
            ]
              .filter(Boolean)
              .join("\n");
            const specResult = await runSpecVerifier(
              {
                taskRequirements: options.userPrompt,
                diffSummary: rescueReport.diffSummary,
                report: rescueReport,
                lastVerificationOutput,
                ...(options.signal ? { signal: options.signal } : {}),
              },
              {
                ...(postEditVerifier.specReviewer
                  ? { specReviewer: postEditVerifier.specReviewer }
                  : {}),
                model: postEditVerifier.criticModel ?? options.model,
              },
            );
            if (!specResult.skipped) {
              specVerifierMetrics.checks += 1;
            }
            trajectory.emit({
              kind: "post_edit_verifier",
              phase: "spec_contract",
              turn,
              repairRound: postEditState.repairRoundsUsed,
              maxRepairRounds: postEditVerifier.maxRepairRounds,
              timestamp: nowIso(),
              passed: specResult.verdict === "pass",
              summary: specResult.skipped
                ? "spec verifier skipped (no live reviewer)"
                : specResult.verdict === "pass"
                  ? "SPEC contract PASS (V23 early rescue)"
                  : `SPEC contract FAIL: ${specResult.violations.join("; ").slice(0, 300)}`,
              ...(specResult.violations.length > 0
                ? { repairInstructions: specResult.violations }
                : {}),
            });
            if (
              specResult.verdict === "fail" &&
              !specResult.skipped &&
              turn < maxTurns
            ) {
              specVerifierMetrics.catches += 1;
              specVerifierMetrics.repairs += 1;
              errorsOrRetries += 1;
              syncRouteSignals(routeSignals, {
                specVerifierCatch: true,
                errorsOrRetries,
              });
              pendingSpecRepairHint =
                buildSpecVerifierRepairPrompt(specResult);
              armFinishRepairGrace(
                finishRepairGrace,
                "post_edit_verifier_repair",
              );
              trajectory.emit({
                kind: "post_edit_verifier",
                phase: "repair_injected",
                turn,
                repairRound: postEditState.repairRoundsUsed,
                maxRepairRounds: postEditVerifier.maxRepairRounds,
                timestamp: nowIso(),
                passed: false,
                repairInstructions: specResult.violations,
                summary: pendingSpecRepairHint.slice(0, 400),
              });
            }
          }
        }

        if (turn === maxTurns) {
          status = "budget_exhausted";
          stopReason = "max_turns";
          trajectory.emit({
            kind: "budget",
            reason: "max_turns",
            detail: `Reached maxTurns=${maxTurns}`,
            timestamp: nowIso(),
          });
        }
      }
    } catch (err) {
      status = options.signal?.aborted ? "aborted" : "failed";
      stopReason = status === "aborted" ? "aborted" : "error";
      error = err instanceof Error ? err.message : String(err);
      emitRunEvent({
        type: "step_failed",
        payload: { error },
      });
    }

    // Normalize token-budget aliases toward the V15-1 canonical stopReason.
    stopReason = normalizeAgentStopReason(stopReason);

    // V12-2: final postEditVerifier pass when the loop exits cleanly or hits
    // turn/token budget after workspace edits, but never got a clean-stop
    // gate (e.g. tenant-isolation-leak / priority-starvation-fix near budget).
    // Records verifierMetrics without injecting repair (no turns remain).
    if (
      postEditVerifier.enabled &&
      !postEditVerifierRan &&
      (status === "completed" ||
        status === "budget_exhausted" ||
        stopReason === "max_turns" ||
        stopReason === "token_budget" ||
        stopReason === "budget_exceeded" ||
        stopReason === "wall_clock" ||
        stopReason === "max_tool_calls")
    ) {
      if (
        !workspaceMutated &&
        (disciplineState.editCount > 0 ||
          trajectory.fileDiffs.length > 0 ||
          workspaceHasChangesSince(options.workspaceRoot, workspaceBaseline))
      ) {
        workspaceMutated = true;
      }
      if (
        workspaceMutated ||
        disciplineState.editCount > 0 ||
        trajectory.fileDiffs.length > 0
      ) {
        try {
          const fallbackDiffs = trajectory.fileDiffs.map((d) => ({
            path: d.path,
            diff: d.diff,
          }));
          const runVerification =
            postEditVerifier.runVerification ?? runWorkspaceVerification;
          const mergedExtraBinDirs = [
            ...(options.extraReadOnlyBinDirs ?? []),
            ...(postEditVerifier.extraReadOnlyBinDirs ?? []),
          ];
          const report = await runVerification({
            workspaceRoot: options.workspaceRoot,
            fallbackDiffs,
            typecheck: postEditVerifier.typecheck,
            runTests: postEditVerifier.runTests,
            ...(postEditVerifier.testCommand
              ? { testCommand: postEditVerifier.testCommand }
              : {}),
            ...(postEditVerifier.tscBinPath
              ? { tscBinPath: postEditVerifier.tscBinPath }
              : {}),
            ...(mergedExtraBinDirs.length > 0
              ? { extraReadOnlyBinDirs: mergedExtraBinDirs }
              : {}),
            timeoutMs: postEditVerifier.timeoutMs,
            ...(options.signal ? { signal: options.signal } : {}),
          });
          postEditVerifierRan = true;
          trajectory.emit({
            kind: "post_edit_verifier",
            phase: "deterministic",
            turn: Math.max(1, trajectory.turns.length),
            repairRound: postEditState.repairRoundsUsed,
            maxRepairRounds: postEditVerifier.maxRepairRounds,
            timestamp: nowIso(),
            passed: report.passed,
            summary: formatVerificationReportSummary(report),
            report,
          });
          if (report.passed) {
            // V27.1: final DiffVerifier gate latches green only when tests ran.
            if (report.testsSkipped !== true) {
              deadEndBreaker?.observeVerificationPassed();
            }
            trajectory.emit({
              kind: "post_edit_verifier",
              phase: "approved",
              turn: Math.max(1, trajectory.turns.length),
              repairRound: postEditState.repairRoundsUsed,
              maxRepairRounds: postEditVerifier.maxRepairRounds,
              timestamp: nowIso(),
              passed: true,
              summary: formatVerificationReportSummary(report),
            });
          } else {
            deadEndBreaker?.observeVerificationFailed();
          }
        } catch {
          // Final gate must never mask the primary stop reason.
        }
      }
    }

    // X14: on timeout / abort / max_turns, restore last-green snapshot when
    // the workspace was dirtied after a successful official verification.
    if (includeBuiltins && lastGreenRecovery.hasPassedVerification) {
      try {
        const restored = await maybeRestoreLastGreenOnTerminal({
          state: lastGreenRecovery,
          stopReason,
          workspaceRoot: options.workspaceRoot,
          restoreSnapshot: restoreLastGreen,
        });
        if (restored) {
          trajectory.emit(
            lastGreenRecoveryEvent({
              turn: Math.max(1, trajectory.turns.length),
              timestamp: nowIso(),
              restored: true,
              stopReason,
            }),
          );
        }
      } catch {
        // Terminal restore is best-effort.
      }
    }

    // Optional rollback on failed / stuck / aborted coding runs.
    if (
      durability.gitSnapshotGuard &&
      durability.hooks.gitSnapshot.rollbackOnFailure &&
      (status === "failed" || status === "aborted")
    ) {
      try {
        const rollback = durability.gitSnapshotGuard.rollbackIfNeeded(true);
        if (rollback) {
          durabilityMeta.rollback = rollback;
          trajectory.emit({
            kind: "git_snapshot",
            action: "rollback",
            timestamp: nowIso(),
            snapshotId: rollback.snapshotId,
            detail: `restored ${rollback.restoredFiles.length} file(s), removed ${rollback.removedFiles.length}`,
          });
        }
      } catch (rollbackError) {
        trajectory.emit({
          kind: "git_snapshot",
          action: "rollback",
          timestamp: nowIso(),
          detail:
            rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError),
        });
      }
    }

    if (durability.checkpointStore) {
      const terminalStatus =
        status === "budget_exhausted" ? "failed" : status;
      durability.checkpointStore.markStatus({
        status: terminalStatus,
        stopReason,
      });
    }

    const completedAt = nowIso();
    emitRunEvent({
      type: status === "completed" ? "run_completed" : "run_cancelled",
      payload: { status, stopReason, ...(error ? { error } : {}) },
    });

    const budgetTotals = runBudgetGuard?.totals();
    const tieringMetrics = (() => {
      if (!tieringRuntime) return undefined;
      const metrics: {
        promptCache?: {
          turns: number;
          stableTransitions: number;
          unstableTransitions: number;
          uniquePrefixHashes: number;
          totalCacheReadInputTokens: number;
          totalCacheCreationInputTokens: number;
          telemetry: ReturnType<PromptCacheTelemetryTracker["getTurns"]>[number][];
        };
        phaseAccounts?: ReturnType<RunBudgetGuard["phaseAccounts"]>;
        estimatedCostUsd?: number;
      } = {};
      if (promptCacheTracker) {
        metrics.promptCache = {
          ...promptCacheTracker.summary(),
          telemetry: [...promptCacheTracker.getTurns()],
        };
      }
      if (runBudgetGuard) {
        metrics.phaseAccounts = runBudgetGuard.phaseAccounts();
        if (budgetTotals) {
          metrics.estimatedCostUsd = budgetTotals.costUsd;
        }
      }
      if (!metrics.promptCache && !metrics.phaseAccounts) return undefined;
      return metrics;
    })();

    const verifierMetrics = postEditVerifier.enabled
      ? verifierMetricsFromEvents(trajectory.events)
      : undefined;

    const exploreAggregate =
      exploreUsageSink.length > 0
        ? aggregateExploreSubagentUsage(exploreUsageSink)
        : undefined;

    const result = trajectory.buildResult({
      runId: options.runId,
      projectId: options.projectId,
      workspaceRoot: options.workspaceRoot,
      status,
      finalOutput,
      startedAt,
      completedAt,
      stopReason,
      ...(error ? { error } : {}),
      ...(isDurabilityArmed(durability) ? { durability: durabilityMeta } : {}),
      ...(budgetTotals ? { estimatedCostUsd: budgetTotals.costUsd } : {}),
      ...(tieringMetrics ? { tiering: tieringMetrics } : {}),
      ...(verifierMetrics ? { verifierMetrics } : {}),
      messages: [...messages],
      toolProfile,
      ...(exploreAggregate
        ? {
            subagentUsage: {
              ...exploreAggregate,
              exploreCalls: exploreUsageSink.length,
            },
          }
        : {}),
      ...(zeroDiffFinishGate
        ? { zeroDiffNudgesTriggered: zeroDiffState.nudgesTriggered }
        : {}),
      ...(deadEndBreaker
        ? { deadEndBreakerTriggers }
        : {}),
      ...(deadEndRollback
        ? {
            deadEndRollbacks,
            rollbackBackend: deadEndRollback.getRollbackBackend(),
            ...(rollbackDiagnosisUsed ? { rollbackDiagnosisUsed: true } : {}),
          }
        : {}),
      ...(behavioralNudges > 0 || postEditVerifier.enabled
        ? { behavioralNudges }
        : {}),
      ...(postEditVerifier.specVerifier ||
      specVerifierMetrics.checks > 0 ||
      specVerifierMetrics.catches > 0 ||
      specVerifierMetrics.repairs > 0
        ? { specVerifier: { ...specVerifierMetrics } }
        : {}),
      ...(longHorizonCompaction.enabled ||
      compactedToolOutputsTotal > 0 ||
      compactedCharsSavedTotal > 0
        ? {
            compactedToolOutputs: compactedToolOutputsTotal,
            compactedCharsSaved: compactedCharsSavedTotal,
          }
        : {}),
      ...(completionGuard ||
      actualDiffPathGate.rejections > 0 ||
      requirementCoverageGate.nudgesTriggered > 0
        ? (() => {
            const t = completionGuard?.getTelemetry();
            // X5-A: count actual-diff required-path rejections in the same
            // preFinishGateTriggers telemetry Baseline already reports.
            // X9-A: also fold requirement-coverage nudges into the same counter.
            const preFinishGateTriggers =
              (t?.preFinishGateTriggers ?? 0) +
              actualDiffPathGate.rejections +
              requirementCoverageGate.nudgesTriggered;
            return {
              bestCheckpointRestores: t?.bestCheckpointRestores ?? 0,
              zeroEditGuardTriggers: t?.zeroEditGuardTriggers ?? 0,
              preFinishGateTriggers,
            };
          })()
        : {}),
      ...(requirementCoverageGate.nudgesTriggered > 0
        ? {
            requirementCoverageNudges:
              requirementCoverageGate.nudgesTriggered,
          }
        : {}),
      ...(hypothesisPivotState.pivotsInjected > 0
        ? { hypothesisPivots: hypothesisPivotState.pivotsInjected }
        : {}),
      ...(postGreenEnabled && postGreenGuard.warningsTriggered > 0
        ? { postGreenStopWarnings: postGreenGuard.warningsTriggered }
        : {}),
      ...(postGreenEnabled && postGreenGuard.restoresTriggered > 0
        ? { postGreenRestores: postGreenGuard.restoresTriggered }
        : {}),
      ...(parallelReadTelemetry.parallelReadBatches > 0
        ? {
            parallelReadBatches: parallelReadTelemetry.parallelReadBatches,
            parallelReadCalls: parallelReadTelemetry.parallelReadCalls,
          }
        : {}),
      ...(promptDomain !== undefined ? { promptDomain } : {}),
      ...(prunedPromptCharsSaved > 0
        ? { prunedPromptCharsSaved }
        : {}),
      ...(importSymbolDiagnosticHints > 0
        ? { importSymbolDiagnosticHints }
        : {}),
      ...(midLoopCoverageNudge.nudgesTriggered > 0
        ? { midLoopCoverageNudges: midLoopCoverageNudge.nudgesTriggered }
        : {}),
      ...(lastGreenRecovery.adhocNudgesTriggered > 0
        ? { postGreenAdhocNudges: lastGreenRecovery.adhocNudgesTriggered }
        : {}),
      ...(lastGreenRecovery.terminalRestoresTriggered > 0
        ? {
            lastGreenTerminalRestores:
              lastGreenRecovery.terminalRestoresTriggered,
          }
        : {}),
      ...(missingTypesPivot.pivotsInjected > 0
        ? { missingTypesPivots: missingTypesPivot.pivotsInjected }
        : {}),
      ...(includeBuiltins
        ? {
            lastGreenRestored:
              lastGreenRecovery.terminalRestoresTriggered > 0,
          }
        : {}),
      ...(crossFileTunnelPivot.pivotsInjected > 0
        ? { crossFileTunnelPivots: crossFileTunnelPivot.pivotsInjected }
        : {}),
      // X2-A adoption metrics (always present when builtins run so callers can
      // assert surgicalFuzzyEdits / syntaxCheckRejections / etc.).
      ...(includeBuiltins ||
      x2Adoption.repoBootstrapInjected ||
      x2Adoption.outputCompressions > 0 ||
      x2Adoption.surgicalFuzzyEdits > 0 ||
      x2Adoption.syntaxCheckRejections > 0 ||
      x2Adoption.steeringInjections > 0 ||
      x2Adoption.turnCheckpoints > 0
        ? { x2Adoption: { ...x2Adoption } }
        : {}),
      // X6-A adaptive / capability / oscillation telemetry.
      // X11-A: when domain pruning ran, report cachePrefixStable=true unless
      // adaptive pressure already observed a mid-run prefix mutation.
      ...(adaptivePressureOpt.enabled ||
      adaptivePressureTelemetry.adaptiveComped > 0 ||
      promptDomain !== undefined
        ? {
            adaptiveComped: adaptivePressureTelemetry.adaptiveComped,
            adaptiveCharsSaved: adaptivePressureTelemetry.adaptiveCharsSaved,
            cachePrefixStable:
              promptDomain !== undefined
                ? adaptivePressureTelemetry.cachePrefixStable !== false
                : adaptivePressureTelemetry.cachePrefixStable,
          }
        : {}),
      ...(capabilityRuntime
        ? {
            runtimeVerifyTriggers: capabilityRuntime.runtimeVerifyTriggers,
            symbolGraphPivots: capabilityRuntime.symbolGraphPivots,
          }
        : {}),
      ...(editOscillationState
        ? {
            oscillationBlocks: editOscillationState.oscillationBlocks,
            tunnelVisionNudges: editOscillationState.tunnelVisionNudges,
          }
        : {}),
      ...(cleanContextCriticState.triggers > 0 || cleanContextCriticState.used
        ? { cleanContextCriticTriggers: cleanContextCriticState.triggers }
        : {}),
    });

    // X6-A: persist Turn-1 experience after a verified-passing completed run.
    if (capabilityRuntime && status === "completed") {
      const anyVerificationPassed = trajectory.verifications.some((v) => v.ok);
      lazyRecordRunExperience({
        runtime: capabilityRuntime,
        runSummary: {
          verified: anyVerificationPassed || lastVerificationPassTurn > 0,
          passed: anyVerificationPassed || lastVerificationPassTurn > 0,
          touchedPaths: [
            ...new Set(trajectory.fileDiffs.map((d) => d.path)),
          ],
        },
      });
    }
    if (capabilityRuntime) {
      await disposeLazyCapabilityBridge(capabilityRuntime);
    }

    return result;
  }

  private async executeToolCalls(
    toolCalls: readonly AgentToolCallRequest[],
    registry: AgentToolRegistry,
    ctx: AgentToolExecutionContext,
    turn: number,
    trajectory: TrajectoryRecorder,
    emitRunEvent: (partial: Omit<AgentRunEvent, "eventId" | "runId" | "timestamp"> & {
      type: AgentRunEvent["type"];
    }) => void,
    deadEndBreaker: DeadEndCircuitBreaker | null = null,
    deadEndRollback: DeadEndRollbackCheckpoint | null = null,
    parallelTelemetry?: ReturnType<typeof createParallelReadTelemetry>,
  ): Promise<AgentToolCallResult[]> {
    // X10-A: bounded parallel read-only batching with dedupe + order preserve;
    // mutating tools stay strictly sequential.
    return executeToolCallsWithParallelReads({
      toolCalls,
      isReadOnly: (name) => registry.isReadOnly(name),
      executeOne: (call) =>
        this.executeOne(
          call,
          registry,
          ctx,
          turn,
          trajectory,
          emitRunEvent,
          deadEndBreaker,
          deadEndRollback,
        ),
      ...(parallelTelemetry ? { telemetry: parallelTelemetry } : {}),
    });
  }

  private async executeOne(
    call: AgentToolCallRequest,
    registry: AgentToolRegistry,
    ctx: AgentToolExecutionContext,
    turn: number,
    trajectory: TrajectoryRecorder,
    emitRunEvent: (partial: Omit<AgentRunEvent, "eventId" | "runId" | "timestamp"> & {
      type: AgentRunEvent["type"];
    }) => void,
    deadEndBreaker: DeadEndCircuitBreaker | null = null,
    deadEndRollback: DeadEndRollbackCheckpoint | null = null,
  ): Promise<AgentToolCallResult> {
    const started = Date.now();
    const timestamp = nowIso();
    trajectory.emit({
      kind: "tool_call",
      turn,
      callId: call.id,
      toolName: call.name,
      arguments: call.arguments,
      timestamp,
    });

    let output;
    try {
      if (ctx.signal?.aborted) {
        throw new Error("Tool call aborted");
      }
      // V24 Path #3: capture clean checkpoint BEFORE the first source edit.
      const toolLower = call.name.toLowerCase();
      if (
        deadEndRollback &&
        (toolLower === "edit_file" || toolLower === "write_file")
      ) {
        deadEndRollback.ensureCleanCheckpoint(ctx.workspaceRoot);
      }
      // V19/V20: hard-block identical/no-op edit_file or repetitive no-edit bash.
      if (deadEndBreaker) {
        const blockedEdit = deadEndBreaker.maybeBlockEdit({
          toolName: call.name,
          arguments: call.arguments ?? {},
          workspaceRoot: ctx.workspaceRoot,
        });
        if (blockedEdit) {
          deadEndBreaker.observeEditResult({
            toolName: call.name,
            arguments: call.arguments ?? {},
            ok: false,
            content: blockedEdit.content,
            workspaceRoot: ctx.workspaceRoot,
          });
          output = {
            ok: false,
            isError: true,
            content: blockedEdit.content,
            data: {
              deadEndBlocked: true,
              reason: blockedEdit.reason,
              fingerprint: blockedEdit.fingerprint,
              streak: blockedEdit.streak,
              ...(blockedEdit.path ? { path: blockedEdit.path } : {}),
            },
          };
        } else {
          const blockedBash = deadEndBreaker.maybeBlockBash({
            toolName: call.name,
            arguments: call.arguments ?? {},
          });
          if (blockedBash) {
            deadEndBreaker.observeBashResult({
              toolName: call.name,
              arguments: call.arguments ?? {},
              ok: false,
              isError: true,
              content: blockedBash.content,
              turn,
              blocked: true,
            });
            output = {
              ok: false,
              isError: true,
              content: blockedBash.content,
              data: {
                deadEndBlocked: true,
                reason: blockedBash.reason,
                fingerprint: blockedBash.fingerprint,
                streak: blockedBash.streak,
              },
            };
          }
        }
      }
      if (!output) {
        // MCP qualified names may arrive without a pre-registered expansion.
        if (!registry.has(call.name) && call.name.startsWith("mcp:")) {
          const { executeMcpTool } = await import("./tools/mcp-tools.js");
          output = await executeMcpTool(call.name, call.arguments, ctx);
        } else {
          output = await registry.execute(call.name, call.arguments, ctx);
        }
      }
    } catch (error) {
      output = {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    const durationMs = Date.now() - started;
    const result: AgentToolCallResult = {
      callId: call.id,
      toolName: call.name,
      ok: output.ok !== false && !output.isError,
      content: output.content,
      durationMs,
      ...(output.isError ? { isError: true } : {}),
      ...(output.data ? { data: output.data } : {}),
      ...(output.fileDiffs ? { fileDiffs: output.fileDiffs } : {}),
      ...(output.verification ? { verification: output.verification } : {}),
    };

    trajectory.emit({
      kind: "tool_result",
      turn,
      callId: call.id,
      toolName: call.name,
      ok: result.ok,
      durationMs,
      content: result.content,
      timestamp: nowIso(),
      ...(result.isError ? { isError: true } : {}),
      ...(result.data ? { data: result.data } : {}),
    });

    if (call.name === "read_file" && result.data?.path) {
      emitRunEvent({
        type: "file_read",
        payload: {
          path: String(result.data.path),
          byteLength: Number(result.data.byteLength ?? 0),
          status: result.ok ? "ok" : "failed",
          ...(typeof result.data.startLine === "number"
            ? { startLine: result.data.startLine }
            : {}),
          ...(typeof result.data.endLine === "number"
            ? { endLine: result.data.endLine }
            : {}),
          ...(typeof result.data.truncated === "boolean"
            ? { truncated: result.data.truncated }
            : {}),
        },
      });
    }

    if (call.name.startsWith("mcp:") || call.name === "mcp_tools") {
      const serverId =
        typeof result.data?.serverId === "string" ? result.data.serverId : "unknown";
      const toolName =
        typeof result.data?.toolName === "string"
          ? result.data.toolName
          : call.name;
      emitRunEvent({
        type: "mcp_tool_call",
        payload: {
          serverId,
          toolName,
          callId: call.id,
          status: result.ok ? "completed" : "failed",
          durationMs,
          resultBytes: Buffer.byteLength(result.content, "utf8"),
          ...(result.isError ? { error: result.content.slice(0, 2_048) } : {}),
        },
      });
    }

    for (const diff of result.fileDiffs ?? []) {
      trajectory.emit({
        kind: "file_diff",
        turn,
        callId: call.id,
        path: diff.path,
        diff: diff.diff,
        timestamp: nowIso(),
        ...(diff.beforeSha256 ? { beforeSha256: diff.beforeSha256 } : {}),
        ...(diff.afterSha256 ? { afterSha256: diff.afterSha256 } : {}),
        ...(diff.backupId ? { backupId: diff.backupId } : {}),
      });
      emitRunEvent({
        type: "diff_ready",
        payload: {
          path: diff.path,
          backupId: diff.backupId,
          afterSha256: diff.afterSha256,
        },
      });
      emitRunEvent({
        type: "apply_result",
        payload: {
          filesWritten: [diff.path],
          outcome: result.ok ? "applied" : "recovery_required",
          ...(diff.backupId ? { backupId: diff.backupId } : {}),
        },
      });
    }

    if (result.verification) {
      trajectory.emit({
        kind: "verification",
        turn,
        callId: call.id,
        ok: result.verification.ok,
        summary: result.verification.summary,
        timestamp: nowIso(),
        ...(result.verification.exitCode !== undefined
          ? { exitCode: result.verification.exitCode }
          : {}),
        ...(result.verification.durationMs !== undefined
          ? { durationMs: result.verification.durationMs }
          : {}),
      });
      emitRunEvent({
        type: "verification_result",
        payload: {
          status: result.verification.ok ? "passed" : "failed",
          reason: result.verification.ok ? "commands_passed" : "command_failed",
          ok: result.verification.ok,
          summary: result.verification.summary.slice(0, 400),
          exitCode: result.verification.exitCode ?? null,
          ...(result.verification.durationMs !== undefined
            ? { durationMs: result.verification.durationMs }
            : {}),
          ...(result.verification.stdout
            ? { stdout: result.verification.stdout.slice(0, 12_000) }
            : {}),
          ...(result.verification.stderr
            ? { stderr: result.verification.stderr.slice(0, 12_000) }
            : {}),
        },
      });
    }

    return result;
  }
}

/** Convenience entry: run a standalone autonomous AgentToolLoop. */
export async function runAgentToolLoop(
  options: AgentToolLoopOptions,
): Promise<AgentToolLoopResult> {
  return new AgentToolLoopEngine().run(options);
}
