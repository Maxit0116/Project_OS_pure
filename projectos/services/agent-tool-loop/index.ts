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
  AgentToolRegistry,
  mergeToolDefinitions,
} from "./tool-registry.js";
export {
  TrajectoryRecorder,
  summarizeToolResultForModel,
} from "./trajectory.js";
export {
  applyHunksToText,
  applyWorkspacePatch,
  buildMatchContextHint,
  findOccurrenceLines,
  SMALL_FILE_FULL_WRITE_BYTES,
} from "./patch-editor.js";
export type { ApplyPatchInput, ApplyPatchResult, PatchHunk } from "./patch-editor.js";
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
} from "./builtins.js";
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
  grepSearchTool,
  editPatchTool,
  editFilePatchTool,
  resolveEditFilePatchHunks,
  applyMultiFilePatchTool,
  refactorSymbolTool,
  runDiagnosticsTool,
  parseTscDiagnostics,
  parseVitestDiagnostics,
  summarizeDiagnostics,
  runIncrementalDiagnostics,
  runShellTool,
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
  SelectImpactedTestsInput,
  SelectImpactedTestsResult,
  ImpactedTestReason,
  ImportGraphSnapshot,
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
export { AGENT_TOOL_LOOP_BUILTIN_NAMES } from "./types.js";
export type {
  AgentToolLoopBuiltinName,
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
} from "./context/index.js";
export type {
  AgentToolLoopPlanningOptions,
  AgentToolLoopCompactionOptions,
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
  footprintReductionRatio,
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
