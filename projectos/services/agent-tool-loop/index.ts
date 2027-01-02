/**
 * Standalone autonomous AgentToolLoop coding & general-task engine.
 *
 * Self-contained under `projectos/services/agent-tool-loop/`. The V2 AG-02
 * integration registers an opt-in `tool-loop` executor via LocalApi /
 * agent-orchestrator; import this module for the engine itself.
 */

export {
  AgentToolLoopEngine,
  runAgentToolLoop,
} from "./loop-engine.js";
export {
  createX2AdoptionCounters,
  resolveRepoBootstrapHook,
  buildRepoBootstrapInjection,
  appendRepoBootstrapToSystemPrompt,
  resolveX2PromptCacheBudget,
  recordX2PrefixHash,
  resolveX2TimeMachineSteering,
  mapSurgicalTierToPatch,
  matchModeFromSurgicalTiers,
  recordSurgicalTier,
  X2_BASH_COMPRESS_THRESHOLD_CHARS,
} from "./x2-adoption.js";
export type {
  X2AdoptionCounters,
  X2AdoptionMetrics,
  X2PromptCacheBudgetRuntime,
  X2TimeMachineSteeringRuntime,
  RepoBootstrapHookConfig,
  RepoBootstrapInjection,
} from "./x2-adoption.js";
export {
  AgentToolRegistry,
  mergeToolDefinitions,
} from "./tool-registry.js";
export {
  TrajectoryRecorder,
  summarizeToolResultForModel,
  truncateOversizedBashContent,
  BASH_RESULT_SOFT_LIMIT_CHARS,
  BASH_RESULT_HEAD_CHARS,
  BASH_RESULT_TAIL_CHARS,
} from "./trajectory.js";
export {
  adaptReplacementIndentation,
  applyHunksToText,
  applyWorkspacePatch,
  buildMatchContextHint,
  expandClosestWindow,
  findClosestPatchCandidates,
  findExactMatches,
  findNormalizedLineMatches,
  findOccurrenceLines,
  formatNumberedLines,
  locatePatchMatches,
  matchModeFromTier,
  normalizeNewlines,
  CLOSEST_WINDOW_MAX_LINES,
  CLOSEST_WINDOW_MIN_LINES,
  SMALL_FILE_FULL_WRITE_BYTES,
} from "./patch-editor.js";
export type {
  ApplyPatchInput,
  ApplyPatchResult,
  ClosestPatchCandidate,
  PatchHunk,
  PatchMatchMode,
  PatchMatchSpan,
  PatchMatchTier,
  PatchMismatchDetails,
} from "./patch-editor.js";
export {
  applyMultiFileTransaction,
  prepareMultiFileEdits,
  checkSourceSyntax,
} from "./multi-file-transaction.js";
export type {
  MultiFileEditSpec,
  MultiFileEditKind,
  MultiFileTransactionInput,
  MultiFileTransactionResult,
  MultiFileMismatchDiagnostic,
  MultiFilePreparedChange,
} from "./multi-file-transaction.js";
export {
  renameSymbolInSource,
  renameSymbolAcrossFiles,
  updateImportsInSource,
  updateImportsInFile,
  shouldRenameIdentifier,
} from "./ast-refactor.js";
export type {
  RenameSymbolInput,
  UpdateImportsInput,
  ImportUpdateSpec,
  ImportRewriteSpec,
} from "./ast-refactor.js";
export {
  createBuiltinTools,
  createBuiltinToolsWithMcp,
  createGoldenTools,
  createFullBuiltinTools,
  createToolsForProfile,
} from "./builtins.js";
export {
  AGENT_TOOL_PROFILES,
  DEFAULT_AGENT_TOOL_PROFILE,
  GOLDEN_TOOL_NAMES,
  FULL_BUILTIN_TOOL_NAMES,
  OPTIONAL_CODE_INTEL_TOOL_NAME,
  OPTIONAL_DELEGATION_TOOL_NAME,
  OPTIONAL_EXPLORE_TOOL_NAME,
  isAgentToolProfile,
  resolveAgentToolProfile,
} from "./tool-profile.js";
export type {
  AgentToolProfile,
  GoldenToolName,
  FullBuiltinToolName,
  CreateGoldenToolsOptions,
} from "./tool-profile.js";
export {
  EXPLORE_CODEBASE_TOOL_NAME,
  EXPLORE_READONLY_TOOL_NAMES,
  EXPLORE_REPORT_MAX_CHARS,
  EXPLORE_CODEBASE_PROMPT_HINT,
  createExploreCodebaseTool,
  createExploreReadOnlyTools,
  runExploreSubagent,
  resolveEnableExploreSubagent,
} from "../harness/explore-subagent.js";
export type {
  ExploreReport,
  ExploreSubagentResult,
  ExploreSubagentUsage,
} from "../harness/explore-subagent.js";
export {
  evaluateCodingToolCall,
  policyErrorContent,
} from "./policy.js";
export {
  assertWorkspaceRelative,
  normalizeWorkspaceRelative,
  pathWithinAllowed,
  resolveWorkspaceFile,
  resolveWorkspaceDestination,
  walkWorkspaceFiles,
} from "./path-safety.js";
export {
  buildMcpBridgeTools,
  executeMcpTool,
  mcpDispatchTool,
  readFileTool,
  listDirTool,
  globFilesTool,
  globTool,
  grepSearchTool,
  grepTool,
  editPatchTool,
  editFilePatchTool,
  editFileTool,
  resolveEditFilePatchHunks,
  resolveEditFileHunks,
  applyEditHunksWithSurgicalFallback,
  writeFileTool,
  codeIntelTool,
  applyMultiFilePatchTool,
  refactorSymbolTool,
  runDiagnosticsTool,
  parseTscDiagnostics,
  parseVitestDiagnostics,
  parseNodeCheckDiagnostics,
  detectDiagnosticsProjectMode,
  hasWorkspaceTsconfig,
  looksLikeEsmSource,
  resolveNodeCheckTarget,
  summarizeDiagnostics,
  runIncrementalDiagnostics,
  DEFAULT_DIAGNOSTICS_TIMEOUT_MS,
  runShellTool,
  bashTool,
  formatExitCodeMarker,
  alignOkWithExitCode,
  listPorcelainPaths,
  isNoisePorcelainPath,
  mergeMutationReport,
  codegraphQueryTool,
  lspDiagnosticsTool,
  lspDefinitionTool,
  lspReferencesTool,
  lspTypeInfoTool,
  selectImpactedTestsTool,
  selectImpactedTests,
  conventionTestCandidates,
  isTestPath,
  isSourcePath,
  buildLenientImportGraph,
  listChangedFilesFromGit,
} from "./tools/index.js";
export type {
  StructuredDiagnostic,
  DiagnosticsCommandResult,
  DiagnosticsCommandRunner,
  DiagnosticsProjectMode,
  SelectImpactedTestsInput,
  SelectImpactedTestsResult,
  ImpactedTestReason,
  ImportGraphSnapshot,
  CodeIntelAction,
} from "./tools/index.js";
export {
  TypeScriptSymbolBridge,
  createTypeScriptSymbolBridge,
  getBridgeDiagnostics,
  getOrCreateTypeScriptBridge,
  disposeTypeScriptBridge,
  clearTypeScriptBridgeCache,
  MAX_REFERENCES,
  MAX_DIAGNOSTICS as MAX_LSP_DIAGNOSTICS,
  MAX_OUTPUT_CHARS as MAX_LSP_OUTPUT_CHARS,
} from "./lsp/index.js";
export type {
  SymbolLocation,
  DefinitionResult,
  ReferenceResult,
  TypeInfoResult,
  BridgeDiagnostic,
  TypeScriptSymbolBridgeOptions,
} from "./lsp/index.js";
export {
  AGENT_TOOL_LOOP_BUILTIN_NAMES,
  AGENT_TOOL_LOOP_GOLDEN_NAMES,
} from "./types.js";
export type {
  AgentToolLoopBuiltinName,
  AgentToolLoopGoldenName,
  AgentToolProfile as AgentToolLoopToolProfile,
  AgentToolLoopEvent,
  AgentToolCallRequest,
  AgentToolCallResult,
  AgentFileDiffRecord,
  AgentVerificationRecord,
  AgentToolDefinition,
  AgentToolExecutionOutput,
  AgentToolExecutionContext,
  LspDiagnostic,
  LspDiagnosticsProvider,
  CodeGraphQueryProvider,
  McpToolBridge,
  AgentToolLoopModel,
  AgentToolLoopBudget,
  AgentToolLoopOptions,
  AgentToolLoopRouteSignals,
  AgentToolLoopTurnRecord,
  AgentToolLoopResult,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentLoopMessage,
} from "./types.js";

/** AG-04 Plan-Execute-Replan hooks (standalone; register via createPlanningTools). */
export {
  PlanExecuteReplanMachine,
  getNextRunnableSubtasks,
  computePlanProgress,
  createPlanningTools,
  PLANNING_TOOL_NAMES,
  DEFAULT_REPLAN_POLICY,
} from "./planning/index.js";
export type {
  PlanMachineOptions,
  PlanningToolName,
  SubtaskStatus,
  PlanSubtask,
  TaskPlan,
  PlanEvent,
  ReplanTriggerReason,
  ReplanPolicy,
  PlanProgress,
  ReplanOp,
  ReplanPatch,
  ReplanPrompt,
  CreatePlanInput,
  UpdatePlanStepInput,
} from "./planning/index.js";

/** AG-05 structured context compaction hooks (standalone; invoke between turns). */
export {
  ContextCompactionEngine,
  compactSession,
  compactSessionSync,
  buildDeterministicSummary,
  estimateTokensFromText,
  estimateTurnTokens,
  estimateSessionTokens,
  mergeBudget,
  thresholdTokens,
  summaryToPromptText,
  DEFAULT_TOKEN_BUDGET,
} from "./compaction/index.js";
export type {
  TaskPlanSnapshot,
  ArtifactPointer,
  CompactedSessionSummary,
  CompactionTurn,
  CompactionSessionState,
  TokenBudgetConfig,
  TokenEstimate,
  CompactionResult,
  LlmSummarizer,
  CompactOptions,
} from "./compaction/index.js";

/** AG-07 durable checkpointing & crash/rate-limit resume (standalone). */
export {
  CheckpointStore,
  resolveRunStateDirectory,
  mergeGitAnchor,
  nativeResume,
  loadResumeState,
  shouldSkipSideEffect,
  CheckpointResumeError,
  withTransientRetry,
  cancellableSleep,
  computeBackoffDelayMs,
  parseRetryAfterMs,
  mergeRetryPolicy,
  classifyProviderError,
  isRetryableFault,
  CheckpointRetryAbortedError,
  CheckpointRetryExhaustedError,
  DEFAULT_CHECKPOINT_RETRY_POLICY,
} from "./checkpoint/index.js";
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
} from "./checkpoint/index.js";

/** AG-08 stuck-loop breaker & hung subprocess watchdog (standalone hooks). */
export {
  StuckLoopBreaker,
  createStuckLoopBreaker,
  fingerprintToolObservation,
  normalizeText,
  DeadEndCircuitBreaker,
  createDeadEndCircuitBreaker,
  normalizeEditSignature,
  normalizeBashCommand,
  normalizeProbeOutput,
  fingerprintBashProbe,
  hasSoftFailureSignal,
  looksLikeVerificationCommand,
  DeadEndRollbackCheckpoint,
  createDeadEndRollbackCheckpoint,
  startWatchedProcess,
  runWatchedProcess,
  fingerprintCommand,
  listProcessGroupPids,
  pidAlive,
} from "./watchdog/index.js";
export type {
  ToolCallObservation,
  StuckLoopReason,
  StuckLoopInterventionKind,
  StuckLoopDiagnosticReport,
  StuckLoopIntervention,
  StuckLoopBreakerOptions,
  DeadEndCircuitBreakerOptions,
  DeadEndEditBlock,
  DeadEndEditBlockReason,
  DeadEndBashPivot,
  DeadEndBashPivotKind,
  DeadEndBashBlock,
  DeadEndBashBlockReason,
  DeadEndRollbackCheckpointOptions,
  DeadEndRollbackAction,
  DeadEndRollbackResult,
  DeadEndRollbackBackend,
  ProcessRunMode,
  ProcessWatchdogStopReason,
  ProcessCleanupMode,
  ProcessWatchdogOptions,
  ProcessWatchdogResult,
  ProcessWatchdogHandle,
} from "./watchdog/index.js";

/** AG-09 + AG-11 isolation, rollback & command permission sandbox (standalone). */
export {
  captureGitSnapshot,
  rollbackToSnapshot,
  diffSinceSnapshot,
  getGitSnapshot,
  listGitSnapshots,
  discardGitSnapshot,
  GitSnapshotError,
  createIsolatedWorktree,
  listIsolatedWorktrees,
  getIsolatedWorktree,
  pathOwnedBySandbox,
  assertPathOwned,
  commitOwnedChanges,
  detectWorktreeConflicts,
  mergeWorktreeBack,
  cleanupWorktree,
  pruneWorktrees,
  loadWorktreeManifest,
  WorktreeManagerError,
  classifyCommand,
  isCommandAllowed,
  OsSandboxWrapper,
  createOsSandboxWrapper,
  resolveOsSandboxCapability,
  getOsSandboxCapability,
  resetOsSandboxCapabilityCache,
  evaluateSoftPolicy,
  resolveHostProjectOsBinDir,
  discoverToolchainBinDirs,
  buildSandboxToolchainEnv,
  resolveProjectOsPackageRoot,
} from "./sandbox/index.js";
export type {
  GitSnapshot,
  SnapshotDiff,
  RollbackResult,
  WorktreeSandbox,
  WorktreeSandboxStatus,
  WorktreeManifest,
  CreateWorktreeOptions,
  MergeWorktreeResult,
  CommandRiskTier,
  CommandPolicyVerdict,
  CommandPolicyInput,
  CommandPolicyDecision,
  OsSandboxMode,
  OsSandboxCapability,
  OsSandboxWrapperOptions,
  OsSandboxWrapInput,
  OsSandboxWrapResult,
} from "./sandbox/index.js";

/** AG-10 Repo Map / Code Graph semantic context + live loop hook helpers. */
export {
  buildRepoMap,
  repoMapToPromptBlock,
  DEFAULT_REPO_MAP_MAX_TOKENS,
  createCodeGraphContextTools,
  CODE_GRAPH_CONTEXT_TOOL_NAMES,
  resolveLoopHooks,
  createPlanningHook,
  createCompactionHook,
  createCodeGraphHookTools,
  buildInjectedRepoMap,
  appendRepoMapToSystemPrompt,
  appendTurnToCompactionState,
  applyCompactionToMessages,
  planEventToLoopEvent,
  ContextCompactor,
  compactStaleToolOutputs,
  maybeCompactLongHorizonContext,
  resolveLongHorizonCompactionConfig,
  buildStaleToolOutputStub,
  shouldTriggerLongHorizonCompaction,
  COMPACTABLE_READ_TOOLS,
  PRESERVE_EDIT_TOOLS,
  LONG_HORIZON_IMMUTABLE_PREFIX,
  DEFAULT_LONG_HORIZON_COMPACTION,
} from "./context/index.js";
export type {
  RepoMapOptions,
  RepoMapFileEntry,
  RepoMapResult,
  CodeGraphContextToolName,
  CodeGraphContextToolOptions,
  SymbolReferenceHit,
  SymbolReferencesResult,
  ImpactSubgraphNode,
  ImpactSubgraphEdge,
  ImpactSubgraphResult,
  PlanningHookConfig,
  CompactionHookConfig,
  RepoMapHookConfig,
  CodeGraphToolsHookConfig,
  ResolvedLoopHooks,
  LongHorizonCompactionConfig,
  ResolvedLongHorizonCompactionConfig,
  LongHorizonCompactionResult,
} from "./context/index.js";
export type {
  AgentToolLoopPlanningOptions,
  AgentToolLoopCompactionOptions,
  AgentToolLoopContextCompactorOptions,
  AgentToolLoopContextCompactionOptions,
  AgentToolLoopRepoMapOptions,
  AgentToolLoopCodeGraphToolsOptions,
  AgentToolLoopCheckpointOptions,
  AgentToolLoopStuckLoopOptions,
  AgentToolLoopSubprocessWatchdogOptions,
  AgentToolLoopCommandSandboxOptions,
  AgentToolLoopGitSnapshotOptions,
  AgentToolLoopDurabilityMeta,
  CommandSandboxStrictness,
  AgentToolLoopModelTieringOptions,
  AgentToolLoopDelegationOptions,
  AgentModelTurnUsage,
  AgentToolLoopTieringMetrics,
} from "./types.js";

/** V4-1 live durability & safety wiring (AG-07/08/09/11 into AgentToolLoop). */
export {
  resolveDurabilityHooks,
  createDurabilityRuntime,
  tryHydrateFromCheckpoint,
  sideEffectIdForToolCall,
  isMutatingToolName,
  filterToolCallsForResume,
  appendCheckpointStep,
  CommandSandbox,
  createCommandSandbox,
  GitSnapshotGuard,
  createGitSnapshotGuard,
  StuckLoopDetector,
  createStuckLoopDetector,
  runShellWithDurability,
} from "./durability/index.js";
export type {
  DurabilityRuntime,
  ResumeHydration,
  CommandSandboxOptions,
  CommandSandboxVerdict,
  GitSnapshotGuardOptions,
  DurabilityShellRunInput,
  DurabilityShellRunResult,
  ResolvedDurabilityHooks,
} from "./durability/index.js";

/** V5-3 Sub-agent delegation & parallel worktree coordinator. */
export {
  remainingParentBudget,
  partitionChildBudget,
  budgetsForBatch,
  collectChildPatch,
  detectFileOverlapConflicts,
  PatchCollectorError,
  SubagentWorktreeCoordinator,
  resolveDelegationConfig,
  createDelegationTools,
  DELEGATION_TOOL_NAMES,
  DEFAULT_DELEGATION_MAX_PARALLEL,
  DEFAULT_DELEGATION_MAX_DEPTH,
} from "./delegation/index.js";
export type {
  CollectedChildPatch,
  SubagentCoordinatorParentContext,
  SubagentWorktreeCoordinatorOptions,
  DelegationToolName,
  SubagentMode,
  SubagentTaskStatus,
  SubagentTaskSpec,
  SubagentUsage,
  SubagentTaskResult,
  ChildBudgetShare,
  ResolvedDelegationConfig,
  DelegationBatchResult,
} from "./delegation/index.js";

/** V6-3 coding discipline (slim prompt, explore-to-edit, pre-finish verify). */
export {
  DEFAULT_CODING_SYSTEM_PROMPT,
  LEGACY_CODING_SYSTEM_PROMPT_CHARS,
  LEGACY_CODING_PREFIX_FOOTPRINT,
  VERIFICATION_TOOL_NAMES,
  EXPLORE_TO_EDIT_NUDGE,
  PRE_FINISH_VERIFICATION_NUDGE,
  resolveCodingDiscipline,
  createCodingDisciplineState,
  isVerificationToolName,
  isSourceEditPath,
  shouldInjectExploreToEditNudge,
  shouldInjectPreFinishVerificationNudge,
  observeToolResultsForDiscipline,
  markExploreToEditInjected,
  markPreFinishVerificationInjected,
  nudgeMessageFor,
  codingDisciplineEvent,
  measureCodingPrefixFootprint,
  measureToolSchemaReduction,
  footprintReductionRatio,
  listProfileToolNames,
  stripJsonSchemaDescriptions,
  slimToolParametersForModel,
} from "./coding-discipline/index.js";
export type {
  AgentToolLoopCodingDisciplineOptions,
  CodingDisciplineNudgeKind,
  CodingDisciplineState,
  CodingDisciplineResolveInput,
  CodingPrefixFootprint,
  ResolvedCodingDiscipline,
} from "./coding-discipline/index.js";

/** Path C V14-1 zero-diff finish gate (premature incomplete_plan exit). */
export {
  ZERO_DIFF_NUDGE_LIMIT,
  ZERO_DIFF_FINISH_NUDGE,
  createZeroDiffFinishGateState,
  resolveZeroDiffFinishGate,
  shouldInjectZeroDiffFinishNudge,
  markZeroDiffFinishNudgeInjected,
  observeEditPathsForZeroDiffGate,
  observeBashMutationForZeroDiffGate,
  zeroDiffFinishGateEvent,
} from "./zero-diff-finish-gate.js";
export type { ZeroDiffFinishGateState } from "./zero-diff-finish-gate.js";

/** X3-A / X4-A completion helpers + actual-diff required-path gate. */
export {
  lockImmutableGoldenCheckpoint,
  shouldLockGoldenFromCommand,
  classifyTestCommand,
  isCanonicalRepoTestCommand,
  PRE_FINISH_GATE_MARKER,
  ACTUAL_DIFF_REQUIRED_PATH_MAX_REJECTIONS,
  listActualWorkspaceDiffPaths,
  extractPromptNamedRequiredPaths,
  formatMissingRequiredPathsReject,
  createActualDiffRequiredPathGateState,
  evaluateActualDiffRequiredPathGate,
} from "./completion-and-checkpoint-guard.js";
export type {
  ActualDiffRequiredPathRejection,
  ActualDiffRequiredPathGateState,
} from "./completion-and-checkpoint-guard.js";

/** X4-A / X5-A protected-file guard for edit_file / write_file / bash. */
export {
  PROTECTED_FILE_MARKER,
  normalizeProtectedPath,
  extractProtectedPathsFromPrompt,
  resolveProtectedPaths,
  isProtectedPath,
  formatProtectedFileError,
  formatProtectedFileBashRevertNotice,
  restoreProtectedPath,
  revertProtectedBashMutations,
} from "./protected-files.js";

/** X5-A external apply-backups scratch root (out of target git tree). */
export {
  DEFAULT_EXTERNAL_SCRATCH_DIRNAME,
  hashWorkspaceRoot,
  resolveExternalScratchRoot,
  ensureExternalAgentScratch,
} from "./scratch-root.js";
export type { EnsureExternalScratchResult } from "./scratch-root.js";

/** X9-A pre-completion requirement coverage gate. */
export {
  REQUIREMENT_COVERAGE_NUDGE_LIMIT,
  REQUIREMENT_COVERAGE_MARKER,
  createRequirementCoverageGateState,
  extractExistingNamedPaths,
  extractActionVerbTargetSymbols,
  indexWorkspaceSourceStems,
  resolveSymbolsToExistingFiles,
  extractRequiredExistingFiles,
  promptHasModificationIntent,
  formatRequirementCoverageGapMessage,
  evaluateRequirementCoverageGate,
  requirementCoverageGateEvent,
  listBashWriteReconciledPaths,
  reconcileEditedFilesFromGit,
} from "./requirement-coverage-gate.js";
export type {
  RequirementCoverageGateState,
  RequirementCoverageGap,
  RequirementCoverageGateEvent,
} from "./requirement-coverage-gate.js";

/** X9-A dead-end assertion-diff Hypothesis Pivot. */
export {
  HYPOTHESIS_PIVOT_MARKER,
  HYPOTHESIS_PIVOT_DEAD_END_THRESHOLD,
  HYPOTHESIS_PIVOT_SIGNATURE_THRESHOLD,
  HYPOTHESIS_PIVOT_MAX_PER_RUN,
  HYPOTHESIS_PIVOT_MAX_CHARS,
  createHypothesisPivotState,
  extractAssertionDiff,
  observeHypothesisPivotFailingOutput,
  observeHypothesisPivotEdit,
  shouldInjectHypothesisPivot,
  buildHypothesisPivotMessage,
  hypothesisPivotEvent,
} from "./assertion-diff-hypothesis-pivot.js";
export type {
  AssertionDiff,
  HypothesisPivotState,
} from "./assertion-diff-hypothesis-pivot.js";

/** X10-A post-green stop guard & regression auto-restore. */
export {
  POST_GREEN_STOP_MARKER,
  POST_GREEN_STOP_WARNING,
  POST_GREEN_STOP_WARNING_LIMIT,
  createPostGreenStopGuardState,
  isRequirementCoverageSatisfied,
  formatPostGreenStopWarning,
  postGreenStopGuardEvent,
  observeOfficialVerificationGreen,
  observePostGreenEdit,
  observePostGreenRegression,
  evaluatePostGreenStopGuard,
  maybeRestoreLastGreenSnapshot,
} from "./post-green-stop-guard.js";
export type {
  PostGreenStopGuardState,
  PostGreenSnapshotHandle,
  PostGreenCaptureSnapshotFn,
  PostGreenRestoreSnapshotFn,
} from "./post-green-stop-guard.js";

/** X14 remaining-budget bash timeout cap. */
export {
  REMAINING_BUDGET_TIMEOUT_FLOOR_MS,
  REMAINING_BUDGET_TIMEOUT_RESERVE_MS,
  capTimeoutToRemainingBudget,
} from "./remaining-budget-timeout.js";

/** X14 last-green snapshot recovery + post-green ad-hoc nudge. */
export {
  LAST_GREEN_RECOVERY_MARKER,
  POST_GREEN_ADHOC_NUDGE_MARKER,
  POST_GREEN_ADHOC_NUDGE,
  POST_GREEN_ADHOC_NUDGE_LIMIT,
  LAST_GREEN_TERMINAL_RESTORE_REASONS,
  createLastGreenRecoveryState,
  observeLastGreenVerification,
  observeDirtiedAfterGreen,
  looksLikeAdHocOrProbeCommand,
  formatPostGreenAdHocNudge,
  evaluatePostGreenAdHocFailureNudge,
  isLastGreenTerminalRestoreReason,
  maybeRestoreLastGreenOnTerminal,
  lastGreenRecoveryEvent,
} from "./last-green-recovery.js";
export type {
  LastGreenRecoveryState,
  LastGreenTerminalRestoreReason,
} from "./last-green-recovery.js";

/** X14 mid-loop requirement-coverage gap nudge. */
export {
  MID_LOOP_COVERAGE_NUDGE_LIMIT,
  MID_LOOP_COVERAGE_MARKER,
  createMidLoopCoverageNudgeState,
  shouldConsiderMidLoopCoverageNudge,
  formatMidLoopCoverageGapMessage,
  evaluateMidLoopCoverageNudge,
  midLoopCoverageNudgeEvent,
} from "./mid-loop-coverage-nudge.js";
export type { MidLoopCoverageNudgeState } from "./mid-loop-coverage-nudge.js";

/** X14 TS2307 / TS2552 missing-types pivot. */
export {
  MISSING_TYPES_PIVOT_MARKER,
  MISSING_TYPES_PIVOT_LIMIT,
  createMissingTypesPivotState,
  collectMissingTypesDiagnosticText,
  extractMissingTypesHits,
  formatMissingTypesPivotHint,
  evaluateMissingTypesPivot,
  missingTypesPivotEvent,
} from "./missing-types-pivot.js";
export type {
  MissingTypesPivotState,
  MissingTypesHit,
} from "./missing-types-pivot.js";

/** X14.1 cross-file single-file tunnel-vision anti-thrash pivot. */
export {
  CROSS_FILE_TUNNEL_PIVOT_MARKER,
  CROSS_FILE_TUNNEL_PIVOT_LIMIT,
  CROSS_FILE_TUNNEL_MIN_EDITS,
  CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS,
  createCrossFileTunnelPivotState,
  observeCrossFileTunnelEdits,
  observeCrossFileTunnelVerification,
  listSiblingSourceFiles,
  formatCrossFileTunnelPivotHint,
  evaluateCrossFileTunnelPivot,
  buildCrossFileCriticEnrichment,
  crossFileTunnelPivotEvent,
} from "./cross-file-tunnel-pivot.js";
export type { CrossFileTunnelPivotState } from "./cross-file-tunnel-pivot.js";

/** X10-A parallel read-only tool batching. */
export {
  PARALLEL_READ_CONCURRENCY,
  PARALLEL_READ_CONCURRENCY_MIN,
  PARALLEL_READ_CONCURRENCY_MAX,
  createParallelReadTelemetry,
  clampParallelReadConcurrency,
  fingerprintReadOnlyCall,
  mapPool,
  executeParallelReadOnlyBatch,
  executeToolCallsWithParallelReads,
} from "./parallel-readonly-batch.js";
export type { ParallelReadTelemetry } from "./parallel-readonly-batch.js";

/** X11-A task-scoped prompt / tool-guidance pruning. */
export {
  TASK_PROMPT_DOMAINS,
  DOMAIN_GUIDANCE_SECTIONS,
  DOMAIN_TOOL_GUIDANCE_APPENDICES,
  IMPORT_SYMBOL_DIAG_HINT_MARKER,
  IMPORT_SYMBOL_DIAG_HINT_LIMIT,
  collectWorkspaceDomainSignals,
  classifyTaskDomain,
  formatDomainGuidanceBlock,
  formatFullDomainGuidanceBlock,
  prunePromptForTaskDomain,
  pruneToolGuidanceAppendices,
  applyAllToolGuidanceAppendices,
  isImportOrSymbolDiagnostic,
  extractImportOrSymbolDiagnostics,
  formatImportSymbolDiagEvent,
} from "./prompt-domain-pruner.js";
export type {
  TaskPromptDomain,
  DomainGuidanceSectionId,
  DomainGuidanceSection,
  DomainToolGuidanceAppendix,
  WorkspaceDomainSignals,
  TaskDomainClassification,
  PromptDomainPruneResult,
} from "./prompt-domain-pruner.js";

/** X4-A mid-run clean-context diagnostic pivot. */
export {
  MID_RUN_PIVOT_FAIL_STREAK,
  MID_RUN_PIVOT_TURN_FLOOR,
  MID_RUN_PIVOT_MAX_PER_RUN,
  MID_RUN_PIVOT_MAX_CHARS,
  createMidRunDiagnosticPivotState,
  looksLikeTestOrCheckCommand,
  observeMidRunBashVerification,
  resetMidRunPivotStreakOnSourceEdit,
  shouldInjectMidRunDiagnosticPivot,
  extractSharpestFailingAssertion,
  listUntouchedSrcSiblings,
  compactGitDiffStat,
  buildMidRunDiagnosticPivotMessage,
} from "./mid-run-diagnostic-pivot.js";
export type { MidRunDiagnosticPivotState } from "./mid-run-diagnostic-pivot.js";

/** X6-A edit-oscillation + tunnel-vision breaker. */
export {
  OSCILLATION_DETECTED_MARKER,
  TUNNEL_VISION_MARKER,
  TUNNEL_VISION_MIN_CONSECUTIVE_EDITS,
  createEditOscillationState,
  observeEditOscillationTests,
  observeSuccessfulEditHash,
  buildOscillationDirective,
  buildTunnelVisionDirective,
  listUntouchedRequiredPaths,
} from "./edit-oscillation-breaker.js";
export type {
  EditOscillationState,
  EditOscillationDirective,
  EditOscillationObserveInput,
} from "./edit-oscillation-breaker.js";

/** X6-A live adaptive turn-pressure wiring (X5-D). */
export {
  ADAPTIVE_TURN_PRESSURE_RATIO,
  ADAPTIVE_CONTEXT_PRESSURE_RATIO,
  createAdaptivePressureLoopTelemetry,
  shouldApplyAdaptiveTurnPressure,
  applyAdaptivePressureToLoopMessages,
  accumulateAdaptivePressureTelemetry,
} from "./x6-adaptive-turn-pressure.js";
export type {
  AdaptivePressureLoopTelemetry,
  ApplyAdaptivePressureToLoopResult,
} from "./x6-adaptive-turn-pressure.js";

/** X6-A lazy capability-bridge wiring (X5-C) + X7-A default runtime verify. */
export {
  createLazyCapabilityBridgeRuntime,
  lazyGetTurnOneRepoExperience,
  lazyGetImpactedSymbolsContext,
  lazyVerifyRuntimeIfApplicable,
  lazyRecordRunExperience,
  disposeLazyCapabilityBridge,
  collectSymbolGraphSiblingPaths,
  appendSymbolGraphToPivot,
  normalizeChangedPath,
  normalizeChangedPaths,
  pickRuntimeEntrypoint,
  isStrongRuntimeEntrypoint,
  buildDefaultRuntimeVerifyCheck,
} from "./x6-capability-bridge.js";
export type { LazyCapabilityBridgeRuntime } from "./x6-capability-bridge.js";

/** X7-A Clean-Context Mid-Run Root-Cause Critic. */
export {
  CLEAN_CONTEXT_CRITIC_MARKER,
  CLEAN_CONTEXT_CRITIC_TURN_FLOOR,
  CLEAN_CONTEXT_CRITIC_OSCILLATION_THRESHOLD,
  CLEAN_CONTEXT_CRITIC_BREAKER_THRESHOLD,
  CLEAN_CONTEXT_CRITIC_MAX_ASSERTION_CHARS,
  CLEAN_CONTEXT_CRITIC_MAX_SOURCE_LINES,
  CLEAN_CONTEXT_CRITIC_MAX_DIAGNOSIS_TOKENS,
  CLEAN_CONTEXT_CRITIC_SYSTEM_PROMPT,
  CLEAN_CONTEXT_HANG_CRITIC_SYSTEM_PROMPT,
  createCleanContextMidRunCriticState,
  shouldRunCleanContextMidRunCritic,
  buildAntiPatternNote,
  readFailingSourceSlice,
  buildCleanContextCriticMessages,
  runCleanContextMidRunCritic,
  commitCleanContextCriticInjection,
} from "./clean-context-mid-run-critic.js";
export type {
  CleanContextMidRunCriticState,
  CleanContextMidRunCriticInput,
  CleanContextMidRunCriticHangContext,
  CleanContextMidRunCriticResult,
  CleanContextMidRunCriticFn,
  CleanContextMidRunCriticDeps,
} from "./clean-context-mid-run-critic.js";

/** X8-A schema self-repair + hang-to-critic escalation. */
export {
  SCHEMA_VALIDATION_ERROR_MARKER,
  validateToolCallArguments,
  buildMinimalValidArgsExample,
  formatSchemaSelfRepairHint,
  isSchemaValidationToolFailure,
} from "./tool-schema-validate.js";
export type {
  ToolSchemaValidationIssue,
  ToolSchemaValidationFailure,
  ToolSchemaValidationSuccess,
  ToolSchemaValidationResult,
} from "./tool-schema-validate.js";
export {
  HANG_PROBE_ESCALATION_THRESHOLD,
  createHangToCriticState,
  isNonMutatingBashProbe,
  noteHangKill,
  noteSourceEditForHangEscalation,
  noteNonMutatingBashProbe,
  shouldEscalateHangToCleanContextCritic,
  markHangCriticFired,
  buildHangAntiPatterns,
  buildHangCriticFailingOutput,
} from "./hang-to-critic-escalation.js";
export type { HangToCriticState } from "./hang-to-critic-escalation.js";

/** Path C V15-1 KV-cache-aware effective token budget + finish/repair grace. */
export {
  KV_CACHE_HIT_COST_RATIO,
  FINISH_REPAIR_GRACE_TURNS,
  FINISH_REPAIR_GRACE_TOKENS,
  computeEffectiveTokens,
  createFinishRepairGraceState,
  armFinishRepairGrace,
  evaluateTokenBudgetExhaustion,
  shouldAutoArmFinishRepairGrace,
  normalizeAgentStopReason,
} from "./effective-token-budget.js";
export type {
  AgentStopReason,
  TokenUsageForBudget,
  FinishRepairGraceState,
  BudgetExhaustionDecision,
} from "./effective-token-budget.js";

/** V8-2 / V11-1 Git-Native Independent Clean-Context Verifier (`DiffVerifier`). */
export {
  DEFAULT_VERIFICATION_TIMEOUT_MS,
  DEFAULT_MAX_DIFF_CHARS,
  DEFAULT_MAX_REPAIR_ROUNDS,
  DEFAULT_POST_EDIT_TIMEOUT_MS,
  DEFAULT_NODE_TEST_TIMEOUT_MS,
  CLEAN_CONTEXT_SYSTEM_PROMPT,
  WORKSPACE_EDIT_TOOL_NAMES,
  collectDiffSummary,
  autoDetectTestCommand,
  ensureNodeTestTimeout,
  resolveVerificationTsc,
  defaultVerificationCommandRunner,
  runWorkspaceVerification,
  formatVerificationReportSummary,
  buildDeterministicRepairPrompt,
  buildCleanContextMessages,
  parseCleanContextVerdict,
  buildCleanContextRepairPrompt,
  CleanContextDiffVerifier,
  createCleanContextDiffVerifier,
  cleanContextDiffVerifierFromRouter,
  resolvePostEditVerifier,
  createPostEditVerifierState,
  shouldRunPostEditVerifier,
  canInjectPostEditRepair,
  isWorkspaceEditToolName,
  workspaceHasUncommittedChanges,
  snapshotWorkspaceFiles,
  workspaceFingerprintChanged,
  workspaceHasChangesSince,
  discoverWorkspaceTsconfigProjects,
  hasWorkspaceTsconfigProjects,
  emptyVerifierMetrics,
  verifierMetricsFromEvents,
  VERIFICATION_CACHE_HIT_NOTE,
  WorkspaceVerificationCache,
  sharedWorkspaceVerificationCache,
  clearSharedWorkspaceVerificationCache,
  digestWorkspaceFingerprint,
  digestVerificationCommands,
  workspaceVerificationFingerprints,
  DEFAULT_SPEC_DIFF_CHAR_BUDGET,
  SPEC_VERIFIER_PRE_EXHAUSTION_REMAINING_TURNS,
  SPEC_VERIFIER_SYSTEM_PROMPT,
  emptySpecVerifierMetrics,
  shouldRunSpecVerifier,
  buildSpecVerifierMessages,
  parseSpecVerifierVerdict,
  buildSpecVerifierRepairPrompt,
  runSpecVerifier,
} from "./verifier/index.js";
export type {
  VerificationTypecheckError,
  VerificationTestFailure,
  DiffSummary,
  VerificationReport,
  DiffVerifierVerdict,
  CleanContextDiffVerifierResult,
  CleanContextDiffVerifierInput,
  VerificationCommandRunner,
  RunWorkspaceVerificationOptions,
  AgentToolLoopPostEditVerifierOptions,
  ResolvedPostEditVerifier,
  PostEditVerifierState,
  PostEditVerifierEventPhase,
  PostEditVerifierEventDetail,
  CleanContextDiffVerifierDeps,
  AgentToolLoopVerifierMetrics,
  WorkspaceFileFingerprint,
  SpecVerifierVerdict,
  SpecVerifierMetrics,
  SpecVerifierResult,
  SpecVerifierInput,
  SpecReviewer,
  SpecVerifierDeps,
} from "./verifier/index.js";

/** AG-12 Model Tiering Router & Prompt-Cache Stability. */
export {
  MODEL_PHASES,
  MODEL_CAPABILITY_TIERS,
  MODEL_PROVIDER_FAMILIES,
  ModelTierRouter,
  createModelTierRouter,
  mergeModelTierRouterConfig,
  DEFAULT_PHASE_TIERS,
  DEFAULT_PHASE_EFFORT,
  DEFAULT_PROVIDER_MODELS,
  stableStringify,
  canonicalizeTools,
  hashPrefixText,
  findVolatilePrefixMarkers,
  buildCacheablePrefix,
  assertPrefixCacheSafe,
  PromptCacheTelemetryTracker,
  RunBudgetGuard,
  mergeRunCostBudget,
  estimateUsageCostUsd,
  DEFAULT_SOFT_TOKEN_RATIO,
  DEFAULT_SOFT_COST_RATIO,
  DEFAULT_RUN_BUDGET_PRICING,
  inferModelPhase,
  isPlanningToolName,
  isVerifierToolName,
  createRoutedAgentToolLoopModel,
  resolveModelTieringHook,
  createModelTieringRuntime,
} from "./model-tiering/index.js";
export type {
  ModelPhase,
  ModelCapabilityTier,
  ModelProviderFamily,
  ModelEffort,
  ModelPhaseRoleConfig,
  ProviderModelMap,
  ModelTierRouterConfig,
  ModelTierSelection,
  ModelTierRouteRequest,
  PromptCachePrefixParts,
  PromptCachePrefixSnapshot,
  PromptCacheTurnTelemetry,
  RunCostBudgetConfig,
  BudgetGuardLevel,
  BudgetSoftAction,
  BudgetGuardVerdict,
  PhaseTokenCostAccount,
  ModelTieringHookConfig,
  UsageDelta,
  PhaseInferContext,
  CreateRoutedAgentToolLoopModelOptions,
  TieredModelResolveContext,
  RoutedModelTurnMeta,
} from "./model-tiering/index.js";
