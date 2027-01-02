/**
 * Agent Harness (runtime) — distinct from Debug HarnessRecord archives
 * (`contracts/harness.ts` / `.projectos/harness/*.json`).
 *
 * H0 ToolPolicy · H1 Ask exploration · H2 Instructions · H3 permissions
 * See `docs/features/Agent-Harness-Dev-Plan.md`.
 *
 * Convention: new tools must register in the tool registry and pass
 * {@link evaluateToolCall} / {@link assertToolAllowed}. Loop steps,
 * verification repair, and the symbol index do not add another spawn
 * or write entry. Do not add a switch that trusts the rest of a run.
 */

export {
  loadModelHarnessDocument,
  modelHarnessSystemDelta,
  resolveModelHarnessVariant,
} from "./model-variants.js";
export {
  loadAgentHarnessConfig,
  saveAgentHarnessConfig,
} from "./harness-config.js";
export {
  buildHarnessInstructions,
  extractEquippedAssetPacksFromTexts,
} from "./instructions.js";
export {
  ASSET_HARNESS_TOOL_SPECS,
  executeAssetHarnessTool,
  type AssetHarnessToolName,
  type AssetHarnessToolSpec,
} from "./asset-tools.js";
export {
  UNTRUSTED_CONTENT_CATALOG,
  UNTRUSTED_CONTEXT_SOURCES,
  projectRulesSection,
} from "./untrusted-context.js";
export type {
  UntrustedContentKind,
  UntrustedContextSource,
} from "./untrusted-context.js";
export {
  AgentMemoryStore,
  hashMemoryIndex,
  parseExplicitMemoryCommand,
  renderMemoryFence,
} from "./memory.js";
export type {
  BuildHarnessInstructionsInput,
  HarnessSkillBody,
} from "./instructions.js";
export {
  loadToolPermissionDocument,
  matchPermissionGlob,
  resolvePermissionRules,
} from "./permissions.js";
export { reconcileInterruptedAgentRuns } from "./interrupted-runs.js";
export { decideHarnessResume } from "./resume-policy.js";
export { runHarnessShell } from "./run-shell.js";
export type { RunHarnessShellInput, RunHarnessShellResult } from "./run-shell.js";
export {
  applyDiffToToolResult,
  deniedToolResult,
  parseFailedTestCount,
  shellCommandToToolResult,
} from "./tool-result.js";
export { loadProjectRules, loadProjectRulesMarkdown } from "./rules.js";
export {
  classifyShellInvocation,
  isDestructiveCommandGuardEnabled,
  loadShellSandboxConfig,
  PROTECTED_PATH_SUFFIXES,
  runSandboxedCommand,
} from "./shell-sandbox.js";
export type {
  RunSandboxedCommandInput,
  RunSandboxedCommandResult,
} from "./shell-sandbox.js";
export {
  AuditTrail,
  createAuditTrail,
  createDestructiveCommandGuard,
  createSecretRedactionMiddleware,
  classifyDestructiveCommand,
  DestructiveCommandGuard,
  enforceLiveDestructiveCommand,
  getLivePathSecretRedactor,
  getSharedSecretRedactionMiddleware,
  isInsideProjectOsDir,
  isLiveDestructiveCommandGuardEnabled,
  purgeLocalPrivacyData,
  redactLivePathText,
  redactLivePathValue,
  redactObject,
  redactText,
  recordLivePathAuditEvent,
  resolveLiveAuditDirectory,
  resolveProjectOsBase,
  SecretRedactionMiddleware,
} from "./security/index.js";
export type {
  AuditTrailActionType,
  AuditTrailAppendInput,
  AuditTrailOptions,
  AuditTrailRecord,
  ClassifyDestructiveCommandInput,
  DestructiveCommandCategory,
  DestructiveCommandDecision,
  DestructiveCommandVerdict,
  LiveDestructiveEnforcement,
  PrivacyPurgeTarget,
  PurgeLocalPrivacyDataOptions,
  PurgeLocalPrivacyDataResult,
  SecretRedactionMiddlewareOptions,
  SecretRedactionType,
} from "./security/index.js";
export {
  DEFAULT_NODE_TEST_TIMEOUT_MS,
  prepareCommandWithNodeTestTimeout,
  prepareCommandWithForegroundServerTimeout,
  prepareCommandWithPipefail,
  prepareCommandWithHangGuards,
  runOsSandboxedCommand,
} from "./os-sandbox-runner.js";
export type {
  RunOsSandboxedCommandInput,
  RunOsSandboxedCommandResult,
} from "./os-sandbox-runner.js";
export {
  escapeSeatbeltPath,
  ensureSeatbeltProfileFile,
  generateSeatbeltProfile,
  getSandboxCapability,
  networkPolicyFromConfig,
  resetSandboxCapabilityCache,
  resolveSandboxCapability,
  resolveBwrapPath,
  canonicalizeIsolationMode,
  wrapSpawnForSeatbelt,
  wrapSpawnForOsSandbox,
  buildBwrapArgv,
  computeBwrapSiblingHideOverlays,
  classifyBwrapHideOverlay,
  bwrapHideOverlayPaths,
  resolveBwrapTmpfsMountPath,
  SANDBOX_EXEC_PATH,
  BWRAP_CANDIDATE_PATHS,
  SYSTEM_READ_PREFIXES,
  SENSITIVE_HOME_SUFFIXES,
  WORKSPACE_SIBLING_HIDE_PATHS,
} from "./seatbelt-profile.js";
export type {
  SandboxCapability,
  SandboxNetworkPolicy,
  SeatbeltProfileInput,
  BuildBwrapArgvInput,
  WrapSpawnForOsSandboxInput,
  BwrapHideOverlay,
  BwrapHideOverlayKind,
} from "./seatbelt-profile.js";
export {
  discoverToolchainBinDirs,
  expandToolchainReadOnlyRoots,
  buildSandboxToolchainEnv,
  offlineNpmEnvVars,
  resolveProjectOsPackageRoot,
  toolchainDirsNeedingRoBind,
  isUnderSystemBinPrefix,
  SYSTEM_BIN_PREFIXES,
  DEFAULT_MAX_TOOLCHAIN_SYMLINK_ENTRIES,
} from "./sandbox-toolchain.js";
export type {
  DiscoverToolchainBinDirsInput,
  BuildSandboxToolchainEnvInput,
} from "./sandbox-toolchain.js";
export {
  projectNodeContextForTask,
  summarizeProjectedNodeConsultation,
} from "./host-node-context.js";
export {
  beginDecisionSubmit,
  completeDecisionAnswer,
  expireDecision,
  expirePendingDecisions,
  listRestoredPendingDecisions,
  resolveDecisionIdempotent,
} from "./decision-lifecycle.js";
export type { RestoredPendingDecisions } from "./decision-lifecycle.js";
export {
  DelegateLiveWaitRegistry,
  sharedDelegateLiveWaitRegistry,
} from "./delegate-live-wait.js";
export type {
  DelegateLiveWaitChild,
  DelegateLiveWaitSnapshot,
  DelegateLiveWaitStatus,
} from "./delegate-live-wait.js";
export {
  DEFAULT_MAX_DISCOVERY_ACTIONS,
  discoveryObservationsMarkdown,
  runBoundedGraphDiscovery,
  summarizeDiscoveryConsultation,
} from "./bounded-graph-discovery.js";
export {
  askPlanDiscoveryMarkdown,
  graphDiscoveryHostFromAssembler,
  runAskPlanGraphDiscovery,
} from "./ask-plan-graph-discovery.js";
export {
  assertToolAllowed,
  evaluateToolCall,
  harnessToolNameFromAgentTool,
  readCapabilityContext,
  writeCapabilityContext,
} from "./tool-policy.js";
export type { EvaluateToolCallOptions } from "./tool-policy.js";
export {
  createAgentWorktree,
  getAgentWorktree,
  getAgentWorktreeDiff,
  listAgentWorktrees,
  loadAgentWorktreeManifest,
  mergeAgentWorktree,
  removeAgentWorktree,
} from "./worktree.js";
export {
  BestOfNWorktreeRunner,
  buildPriorFailureBrief,
  countDiffLinePenalty,
  createBestOfNWorktreeRunner,
  createIsolatedAttemptWorkspace,
  formatPriorFailureBriefForPrompt,
  isGitRepository,
  promoteCandidateToTarget,
  removeIsolatedAttemptWorkspace,
  scoreBestOfNCandidate,
} from "./best-of-n-worktree-runner.js";
export type {
  BestOfNAttemptContext,
  BestOfNCandidateSummary,
  BestOfNMode,
  BestOfNResult,
  BestOfNWorktreeRunnerOptions,
  PriorFailureBrief,
} from "./best-of-n-worktree-runner.js";
export {
  DagWorktreeOrchestrator,
  createDagWorktreeOrchestrator,
  createHeterogeneousDagExecutor,
  createRuntimeSessionDagExecutor,
  findOwnershipViolations,
  listConflictedFiles,
  validateTaskDag,
} from "./dag-worktree-orchestrator.js";
export type {
  DagConflictResolver,
  DagConflictResolverInput,
  DagConflictResolverResult,
  DagEngineId,
  DagNodeExecutor,
  DagNodeExecutorContext,
  DagNodeExecutorResult,
  DagNodeResult,
  DagNodeSpec,
  DagNodeStatus,
  DagOrchestratorLifecycleEvent,
  DagOrchestratorLifecycleHandler,
  DagPostMergeDiffVerify,
  DagPostMergeDiffVerifyInput,
  DagPostMergeDiffVerifyResult,
  DagRunResult,
  DagRuntimeVerifierSpec,
  DagVerifyCommandResult,
  DagWorktreeOrchestratorOptions,
  ValidateTaskDagErr,
  ValidateTaskDagOk,
  ValidateTaskDagResult,
} from "./dag-worktree-orchestrator.js";
export {
  DagWorktreeRuntime,
  createDagWorktreeRuntime,
} from "./dag-worktree-runtime.js";
export type {
  DagRuntimeEvent,
  DagRuntimeEventHandler,
  DagRuntimeEventType,
  DagRuntimeLoopEngineLike,
  DagRuntimeLoopOptionsBase,
  DagRuntimeResult,
  DagRuntimeWorker,
  DagWorktreeRuntimeOptions,
} from "./dag-worktree-runtime.js";
export {
  DEFAULT_HARNESS_ENGINE_ORDER,
  HarnessEngineDispatcher,
  createHarnessEngineDispatcher,
  defaultCommandForEngine,
  normalizeDagRuntimeEvent,
  normalizeRuntimeStreamEvent,
} from "./engine-dispatcher.js";
export type {
  EngineCapabilityProber,
  EngineCapabilitySnapshot,
  EngineDispatchRequest,
  EngineDispatchResult,
  ExternalCliHarnessEngineId,
  HarnessEngineDispatcherOptions,
  HarnessEngineId,
  ResolvedHarnessEngineId,
  UnifiedEngineEvent,
  UnifiedEngineEventHandler,
} from "./engine-dispatcher.js";
export {
  allocateFreePort,
  formatRuntimeVerificationDiagnostic,
  runRuntimeVerification,
} from "./runtime-verifier.js";
export type {
  RuntimeAssertionResult,
  RuntimeHttpAssertion,
  RuntimeParallelBurst,
  RuntimeReadyCheck,
  RuntimeVerificationResult,
  RuntimeVerifierSpec,
} from "./runtime-verifier.js";
export {
  CLAUDE_CODE_COMMAND,
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_COMMAND,
  CODEX_RUNTIME_ID,
  ClaudeCodeAdapter,
  CodexCliAdapter,
  ExternalCliExecutorAdapter,
  NdjsonStreamParser,
  createRuntimeAdapters,
  normalizeAcpEvent,
  normalizeClaudeCodeEvent,
  normalizeCodexEvent,
  withFlagshipAliases,
  probeClaudeCode,
  probeCodex,
  probeRuntimeBinaries,
  selectRuntimeAdapter,
  whichOnPath,
  lookupRuntimeSession,
  upsertRuntimeSession,
  loadRuntimeSessionStore,
  persistCompletedSession,
  buildCliTimeoutDiagnostics,
} from "./runtime-adapters/index.js";
export type {
  ApprovalDecision,
  ApprovalRequest,
  CodingEngineId,
  CodingEnginePreference,
  CodingRuntimeRunInput,
  CodingRuntimeSession,
  CodingRuntimeStreamEvent,
  FlagshipRuntimeStreamEventType,
  RuntimeAdapter,
  RuntimeHangDiagnostics,
  RuntimePreference,
  RuntimeProbeResult,
  RuntimeProfileId,
  RuntimeRunInput,
  RuntimeRunResult,
  RuntimeSessionAdapterId,
  RuntimeSessionRecord,
  RuntimeStreamEvent,
  RuntimeUsage,
  WorktreeBinding,
} from "./runtime-adapters/index.js";
export {
  AcpJsonRpcAdapter,
  AcpAdapter,
  CodexAdapter,
  AgentToolLoopAdapter,
  CodingEngineSelector,
  DEFAULT_CODING_ENGINE_ORDER,
  probeAvailableRuntimes,
  selectCodingEngine,
  selectCodingEngineId,
} from "./runtime-adapters/index.js";
export { createExecutorRegistry } from "./default-executors.js";
export type { CreateExecutorRegistryOptions } from "./default-executors.js";
export {
  isRuntimeExecutorSelection,
  resolveModelExecution,
  resolveRuntimePreference,
  runExecutorMetadata,
} from "./executor-selection.js";
export type { ModelExecutionSnapshot } from "./executor-selection.js";
export {
  queryTypeScriptProject,
  runTsQueryCli,
  formatTsQueryUsage,
  tsQueryHintWhenRelevant,
  TS_QUERY_CLI_HINT,
} from "./ts-query-cli.js";
export type {
  TsQueryCommand,
  TsQueryOptions,
  TsQueryResult,
  TsSymbolInfo,
  TsRefSite,
  TsDiagnosticInfo,
} from "./ts-query-cli.js";
export {
  TsLanguageService,
  getOrCreateTsLanguageService,
  disposeTsLanguageService,
  disposeAllTsLanguageServices,
  findNearestTsconfig,
  isTsEditPath,
  formatTsDiagnosticLines,
  formatTsDiagnosticsBlock,
  formatImportCycleBlock,
  formatCompactCrossFileDiagLines,
  formatPostEditImpactBlocks,
  truncateCrossFileDiagLine,
  crossFileDiagnosticSignature,
  clearCrossFileDiagnosticDebounce,
  appendTsDiagnosticsBlock,
  prependTsDiagnosticsBlock,
  prependPostEditImpactBlocks,
  collectInlineTsDiagnostics,
  collectPostEditTsImpact,
  TS_DIAGNOSTICS_BLOCK_HEADER,
  IMPORT_CYCLE_BLOCK_HEADER,
  MAX_CROSS_FILE_INLINE_LINES,
  CROSS_FILE_LINE_MAX_CHARS,
} from "./ts-language-service.js";
export type {
  TsDiagEntry,
  TsSymbolHit,
  TsLanguageServiceOptions,
  TsPostEditCrossFileImpact,
  TsPostEditCrossFileImpactOptions,
  TsPostEditImpactFormatOptions,
  TsPostEditImpactFormatResult,
  TsImportCycle,
} from "./ts-language-service.js";
export {
  analyzeCommandTimeout,
  withNodeTestTimeout,
  withBashPipefail,
  withForegroundServerTimeout,
  looksLikeForegroundLongLivedServer,
  commandAlreadyBoundedOrBackgrounded,
  foregroundServerHangHint,
  shellSingleQuote,
  DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC,
} from "./hang-diagnostics.js";
export type {
  HangDiagnosticReport,
  TestRunnerKind,
} from "./hang-diagnostics.js";
export {
  DEFAULT_CONTEXT_COMPACTOR_CONFIG,
  buildToolResultStub,
  compactContextMessages,
  countPreservedPrefix,
  estimateMessageTokens,
  estimateMessagesTokens,
  estimateTokensFromText,
  maybeCompactContextMessages,
  measurePrefixTokenReuse,
  resolveContextCompactorConfig,
  segmentTurnsAfterPrefix,
  validateToolCallPairing,
} from "./context-compactor.js";
export type {
  CompactorMessage,
  CompactorToolCall,
  ContextCompactorConfig,
  ContextCompactorResult,
  ContextCompactorStrategy,
  PrefixReuseMeasurement,
  ResolvedContextCompactorConfig,
  ToolPairingReport,
} from "./context-compactor.js";
export {
  EXPLORE_CODEBASE_TOOL_NAME,
  EXPLORE_READONLY_TOOL_NAMES,
  EXPLORE_REPORT_MAX_CHARS,
  EXPLORE_CODEBASE_PROMPT_HINT,
  DEFAULT_EXPLORE_MAX_TURNS,
  DEFAULT_EXPLORE_MAX_TOKENS,
  DEFAULT_EXPLORE_MAX_WALL_CLOCK_MS,
  DEFAULT_EXPLORE_MAX_TOOL_CALLS,
  aggregateExploreSubagentUsage,
  appendExplorePromptHint,
  assertExploreToolsAreReadOnly,
  buildExploreReportText,
  createExploreCodebaseTool,
  createExploreReadOnlyTools,
  emptyExploreReport,
  guardExploreReadOnlyTools,
  isExploreReadOnlyToolName,
  isExploreWriteToolName,
  parseExploreReport,
  refuseExploreWriteAttempt,
  resolveEnableExploreSubagent,
  resolveExploreBudget,
  runExploreSubagent,
} from "./explore-subagent.js";
export type {
  ExploreCodebaseToolDeps,
  ExploreReadOnlyToolName,
  ExploreRelevantFile,
  ExploreReport,
  ExploreSubagentOptions,
  ExploreSubagentResult,
  ExploreSubagentUsage,
} from "./explore-subagent.js";
export {
  DEFAULT_ESCALATE_ON_BEST_OF_N_ATTEMPT,
  DEFAULT_FAST_MODEL,
  DEFAULT_MAX_REASONING_TURNS_PER_TASK,
  DEFAULT_MODEL_TIER_CONFIG,
  DEFAULT_REASONING_MODEL,
  ModelTierRouter,
  createModelTierRouter,
  createTieredModelProvider,
  isReasoningModelId,
  isUnsupportedModelError,
  normalizeMessagesForModelTier,
  resolveModelTierConfig,
} from "./model-tier-router.js";
export type {
  ModelTier,
  ModelTierConfig,
  ModelTierDecision,
  ModelTierEscalationReason,
  ModelTierRouteContext,
  ModelTierUsageStats,
  OpenAiCompatibleChatMessage,
  TieredModelProvider,
  TieredModelProviderOptions,
} from "./model-tier-router.js";
export {
  DEFAULT_DIFF_VERIFIER_ESCALATE_AT,
  DEFAULT_HETEROGENEOUS_FAST_MODEL,
  DEFAULT_HETEROGENEOUS_FLAGSHIP_MODEL,
  DEFAULT_HETEROGENEOUS_TIER_CONFIG,
  DEFAULT_MAX_FLAGSHIP_TURNS_PER_TASK,
  DEFAULT_MULTIFILE_COMPLEXITY_THRESHOLD,
  TieredModelRouter,
  createHeterogeneousTieredProvider,
  createRouteSignalState,
  createTieredModelRouter,
  createTieredRouterProvider,
  resolveFlagshipEnvConfig,
  resolveHeterogeneousTierConfig,
  routeContextFromSignals,
} from "./model-router.js";
export type {
  FlagshipEnvConfig,
  HeterogeneousEscalationReason,
  HeterogeneousModelTier,
  HeterogeneousRouteContext,
  HeterogeneousTierConfig,
  HeterogeneousTierDecision,
  HeterogeneousTierUsageStats,
  HeterogeneousTieredProvider,
  HeterogeneousTieredProviderOptions,
  RouteSignalState,
  TierUsageBreakdown,
  TierUsageBucket,
} from "./model-router.js";
export {
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_PREVIEW_MAX_CHARS,
  DEFAULT_TRAJECTORY_STORE_DIR,
  REDACTED_SECRET_PLACEHOLDER,
  TRAJECTORY_JSONL_NAME,
  TRAJECTORY_RUNS_DIR_NAME,
  TrajectoryStore,
  redactTrajectorySecrets,
} from "./trajectory-store.js";
export type {
  CodingTrajectoryRecord,
  CodingTrajectoryTokens,
  CodingTrajectoryToolCall,
  RegressionCaseManifest,
  TrajectoryFailureAnalysis,
  TrajectoryFailureClass,
  TrajectoryFailureCluster,
  TrajectoryFailureHotspot,
  TrajectoryStoreOptions,
} from "./trajectory-store.js";
export {
  ATTEMPT_LEDGER_MAX_LINES,
  CompletionAndCheckpointGuard,
  DIRTY_SINCE_LAST_TEST_REJECT,
  FLAT_REGRESS_CYCLE_THRESHOLD,
  POST_ROLLBACK_EDIT_NUDGE,
  POST_ROLLBACK_ZERO_EDIT_TURNS,
  PRE_FINISH_GATE_MAX_REJECTIONS,
  TIME_TO_FIRST_EDIT_NUDGE,
  TIME_TO_FIRST_EDIT_NUDGE_COOLDOWN_TURNS,
  TIME_TO_FIRST_EDIT_TOOL_CALL_THRESHOLD,
  TIME_TO_FIRST_EDIT_TURN_THRESHOLD,
  ZERO_EDIT_FINISH_REJECT,
  buildAttemptAndDiffLedger,
  createCompletionAndCheckpointGuard,
  extractPromptNamedExistingPaths,
  formatUntouchedPromptFilesWarning,
  isGitRepo,
  isStrictlyBetterScore,
  listDiffNameOnly,
  listModifiedSourceFiles,
  parseTestRunnerScore,
  resolveCompletionAndCheckpointGuard,
} from "./completion-and-checkpoint-guard.js";
export type {
  BestCheckpoint,
  CompletionAndCheckpointGuardOptions,
  CompletionAndCheckpointTelemetry,
  PreFinishGateReason,
  PreFinishGateRejection,
  TestScore,
  TimeToFirstEditNudge,
} from "./completion-and-checkpoint-guard.js";
export {
  INCREMENTAL_CHECKPOINT_REF_PREFIX,
  IncrementalPatchCheckpointError,
  IncrementalPatchCheckpointManager,
  createIncrementalPatchCheckpointManager,
} from "./incremental-patch-checkpoint.js";
export type {
  DiffSinceCheckpointResult,
  IncrementalPatchCheckpointManagerOptions,
  PatchCheckpointMetadata,
  PatchCheckpointRecord,
  RestorePatchCheckpointResult,
} from "./incremental-patch-checkpoint.js";
export {
  CLEAN_CONTEXT_VERIFIER_PACKET_VERSION,
  DEFAULT_VERIFIER_DIFF_BYTE_BUDGET,
  DEFAULT_VERIFIER_DIFF_LINE_BUDGET,
  DEFAULT_VERIFIER_OUTPUT_BYTE_BUDGET,
  buildCompactCleanContextVerifierPacket,
  buildVerificationCommandSummary,
  compactUnifiedDiffHunks,
  diffFilePriority,
  estimateVerifierPacketTokens,
  extractAcceptanceCriteria,
  extractTargetFilesFromPrompt,
  formatCompactVerifierPacketText,
  isLockfileOrGeneratedPath,
  listChangedFilesFromUnifiedDiff,
  runVerifierPreflight,
} from "./clean-context-verifier-packet.js";
export type {
  BuildCompactVerifierPacketInput,
  CompactDiffHunkFile,
  CompactVerifierPacket,
  VerificationCommandSummary,
  VerifierPreflightCode,
  VerifierPreflightFinding,
  VerifierPreflightReport,
  VerifierPreflightSeverity,
} from "./clean-context-verifier-packet.js";
export {
  buildWorktreeCacheEnv,
  ensureRealCacheDir,
  isBwrapSafeCachePath,
  isPathInsideRoot,
  listWorktreeCacheBindMounts,
  repoCacheNamespace,
} from "./worktree-cache-sharing.js";
export type {
  WorktreeCacheEnvResult,
  WorktreeCacheMode,
  WorktreeCachePaths,
  WorktreeCacheSharingInput,
} from "./worktree-cache-sharing.js";
export {
  allocateEphemeralPort,
  createRuntimeResourceScavenger,
  isLocalPortInUse,
  RuntimeResourceScavenger,
} from "./runtime-resource-scavenger.js";
export type {
  RuntimeResourceScavengerOptions,
  ScavengeOptions,
  ScavengerReport,
  ScavengerSignalRecord,
  ScavengerStraggler,
  ScavengerStragglerKind,
  TrackedPort,
  TrackedProcessGroup,
  TrackedTempDir,
} from "./runtime-resource-scavenger.js";
export {
  buildMergeConflictPacket,
  createSemanticWorktreeMerger,
  mergeWorktreeBranches,
  relativizeRepoPath,
  resolveSemanticWorktreeMerge,
  tryAdditiveResolve,
} from "./semantic-worktree-merge.js";
export type {
  AdditiveResolveKind,
  MergeConflictHunk,
  MergeConflictPacket,
  MergeConflictReason,
  SemanticMergeResult,
  SemanticMergeStatus,
  SemanticWorktreeMergeInput,
} from "./semantic-worktree-merge.js";
export {
  createCapabilityBridge,
  createUnifiedHarnessCapabilityBridge,
  CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
  IMPACTED_SYMBOLS_CONTEXT_MAX_TOKENS,
  TURN_ONE_REPO_EXPERIENCE_MAX_TOKENS,
  VERIFY_RUNTIME_DIAGNOSTIC_MAX_TOKENS,
} from "./x3-capability-bridge.js";
export type {
  BridgeTelemetry,
  CapabilityBridge,
  CapabilityBridgeOptions,
  LookupDependencySignatureBridgeOptions,
  LookupDependencySignatureBridgeResult,
  SelectImpactConeTestsBridgeResult,
  SelectImpactConeTestsOptions,
  SyncIncrementalSymbolCacheBridgeResult,
  UnifiedHarnessCapabilityBridge,
} from "./x3-capability-bridge.js";
export {
  PARETO_ROUTE_ROLES,
  ROLE_ROUTING_PROFILE_IDS,
  ROLE_ROUTING_PROFILES,
  RoleRoutingProfileRouter,
  createRoleRoutingProfileRouter,
  getRoleRoutingProfile,
  listRoleRoutingProfiles,
  paretoRoleToCognitiveRole,
  roleRoutingProfileToRouterConfig,
} from "./role-routing-profiles.js";
export type {
  ParetoRouteRole,
  RoleRoutingBudgetSnapshot,
  RoleRoutingProfile,
  RoleRoutingProfileDecision,
  RoleRoutingProfileId,
  RoleRoutingProfileRouterOptions,
  RoleRoutingTierTargets,
} from "./role-routing-profiles.js";
export {
  trySemanticAdditiveMergeResolve,
  createWorktreeOrchestrator,
  WorktreeOrchestrator,
} from "./dag-worktree-orchestrator.js";
