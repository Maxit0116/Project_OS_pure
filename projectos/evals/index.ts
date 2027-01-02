/**
 * Deterministic Agent Eval benchmark suite.
 *
 * Plug any engine in via `EvalAgentRunner`, grade with file/command/trajectory
 * assertions, and compare Pass@1 across V1→V2→V3→V4 iterations.
 */

export type {
  EvalAgentRunner,
  EvalBestOfNTelemetry,
  EvalCategory,
  EvalCommandSpec,
  EvalFileAssertion,
  EvalGradeResult,
  EvalGradingSpec,
  EvalReport,
  EvalRunTrace,
  EvalTaskContext,
  EvalTaskDefinition,
  EvalTaskReport,
  EvalTaskSuite,
  EvalToolCallTrace,
  FailureTaxonomy,
  NonFatalEvalStopReason,
  RegressionGateResult,
  RegressionGateThresholds,
  ReportComparison,
  TrajectoryClassification,
  TrajectoryFailureDistribution,
} from "./types.js";

export {
  NON_FATAL_EVAL_STOP_REASONS,
  isNonFatalEvalStopReason,
} from "./types.js";

export {
  EVAL_TASKS,
  CORE_EVAL_TASKS,
  ENDURANCE_EVAL_TASKS,
  REALWORLD_EVAL_TASKS,
  SELF_REPO_EVAL_TASKS,
  LARGE_REPO_EVAL_TASKS,
  REAL_REPO_REPLAY_EVAL_TASKS,
  RUNTIME_FULLSTACK_EVAL_TASKS,
  HARD_ENGINEERING_EVAL_TASKS,
  TIER3_ENGINEERING_EVAL_TASKS,
  X5B_HARD_REGRESSION_EVAL_TASKS,
  HARD_RUNTIME_REGRESSION_EVAL_TASKS,
  HARD_ARCHITECTURE_REFACTOR_EVAL_TASKS,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASKS,
  getEvalTask,
  listEvalTaskIds,
} from "./tasks/index.js";

export {
  RUNTIME_FULLSTACK_EVAL_TASK_DEFINITIONS,
  RUNTIME_FULLSTACK_TASK_IDS,
  buildRuntimeFullstackSpec,
  isRuntimeFullstackTaskId,
} from "./suites/runtime-fullstack/index.js";
export type { RuntimeFullstackTaskId } from "./suites/runtime-fullstack/index.js";

export {
  HARD_ENGINEERING_EVAL_TASK_DEFINITIONS,
  buildHardEngFullstackSpec,
  isHardEngFullstackTaskId,
  HARD_ENG_FULLSTACK_TASK_ID,
} from "./suites/hard-engineering/index.js";

export { TIER3_ENGINEERING_EVAL_TASK_DEFINITIONS } from "./suites/tier3-engineering/index.js";

export {
  X5B_HARD_REGRESSION_EVAL_TASK_DEFINITIONS,
  X5B_HARD_REGRESSION_TASK_IDS,
  X5B_HARD_REGRESSION_SUITE_ID,
} from "./suites/x5b-hard-regressions/index.js";

export {
  HARD_RUNTIME_NEW_EVAL_TASK_DEFINITIONS,
  HARD_RUNTIME_NEW_TASK_IDS,
  HARD_RUNTIME_REGRESSION_EVAL_TASK_DEFINITIONS,
  HARD_RUNTIME_REGRESSION_SUITE_ID,
  HARD_RUNTIME_REGRESSION_TASK_IDS,
} from "./suites/hard-runtime-regressions/index.js";

export {
  HARD_ARCHITECTURE_REFACTOR_EVAL_TASK_DEFINITIONS,
  HARD_ARCHITECTURE_REFACTOR_SUITE_ID,
  HARD_ARCHITECTURE_REFACTOR_TASK_IDS,
} from "./suites/hard-architecture-refactor/index.js";

export {
  HARD_POLYGLOT_AND_SPEC_CONTRACT_EVAL_TASK_DEFINITIONS,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_SUITE_ID,
  HARD_POLYGLOT_AND_SPEC_CONTRACT_TASK_IDS,
} from "./suites/hard-polyglot-and-spec-contract/index.js";

export {
  formatOfflineVerifyJson,
  formatOfflineVerifyMarkdown,
  runOfflineVerify,
} from "./offline-verify.js";
export type {
  OfflineVerifyCheck,
  OfflineVerifyOptions,
  OfflineVerifyReport,
} from "./offline-verify.js";

export {
  REAL_REPO_REPLAY_EVAL_TASK_DEFINITIONS,
  REAL_REPO_REPLAY_TASK_IDS,
  materializeRealRepoReplaySuite,
  materializeRealRepoReplayWorkspace,
  smokeBehavioralGrade,
  countSnapshotTsSources,
  projectosRootForReplay,
} from "./suites/real-repo-replay/index.js";

export {
  DEFAULT_EVAL_SUITE,
  EVAL_SUITE_IDS,
  filterCodingTasksBySuite,
  normalizeSuiteId,
  suiteIncludesCodingTasks,
  suiteIncludesMultiLangCommitReplay,
  suiteIncludesStress,
  taskSuitesOf,
} from "./suites.js";
export type { EvalSuiteId } from "./suites.js";

export {
  MULTI_LANG_COMMIT_REPLAY_FIXTURES,
  MULTI_LANG_COMMIT_REPLAY_SUITE_ID,
  adaptEvalRunnerToCommitReplay,
  commitReplayGradesToEvalTraces,
  commitReplaySuiteToEvalReport,
  createGoldPatchRunner,
  createNoopRunner,
  listMultiLangCommitReplayFixtureIds,
  normalizeCommitReplayTelemetry,
  runCommitReplaySuite,
  runMultiLangCommitReplayEval,
  summarizeCommitReplayToolCalls,
} from "./multi-lang-commit-replay/index.js";

export {
  STRESS_SCENARIOS,
  getStressScenario,
  listStressScenarioIds,
  runStressSuite,
  stressCategoryToEval,
} from "./stress/index.js";
export type {
  RunStressSuiteResult,
  StressScenario,
  StressScenarioCategory,
  StressScenarioMetrics,
  StressScenarioResult,
} from "./stress/index.js";

export {
  applyExpectedOverlay,
  diffChangedPaths,
  ensureFixtureGitRepo,
  evalsRootDir,
  expectedDirFor,
  fixtureDirFor,
  listFilesRecursive,
  materializeFixture,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "./fixtures.js";

export {
  FILE_MUTATION_TOOL_EQUIVALENTS,
  effectiveMaxTurns,
  emptyTaxonomyCounts,
  gradeTask,
  hasConsecutiveToolErrorLoop,
  hasIdenticalFailingToolLoop,
  projectosRootDir,
  shouldFailStuckLoop,
  toolCallIdentityKey,
  trajectoryHasRequiredTool,
  workspacePath,
} from "./grader.js";

export {
  TRAJECTORY_FAILURE_PRIORITY,
  classifySuiteTrajectories,
  classifyTrajectory,
  emptyTrajectoryTaxonomyCounts,
  fixHintFor,
  isFatalTimeoutOrHang,
  normalizeFailureTaxonomy,
  pickPrimaryBucket,
  stripBenignSandboxMetadata,
} from "./classifier.js";

export {
  INVALID_DUE_TO_QUOTA,
  PROVIDER_QUOTA_ERROR_RE,
  PROVIDER_QUOTA_TAXONOMY,
  detectProviderQuotaError,
  isProviderQuotaErrorText,
} from "./provider-quota.js";
export type {
  InvalidDueToQuotaFlag,
  ProviderQuotaMatch,
} from "./provider-quota.js";

export {
  assertRegressionFixture,
  failureToRegressionFixture,
} from "./failure-to-regression.js";
export type {
  FailureToRegressionFixture,
  FailureTrajectoryLike,
  RegressionAssertion,
  RegressionAssertionKind,
} from "./failure-to-regression.js";

export {
  KeyedAsyncLock,
  advancePaginationCursor,
  builtInEdgeCaseProbes,
  decodePaginationCursor,
  encodePaginationCursor,
  probeChunkBoundaries,
  runEdgeCaseProbes,
} from "./edge-case-probe.js";
export type {
  EdgeCaseProbeCase,
  EdgeCaseProbeKind,
  EdgeCaseProbeReport,
  EdgeCaseProbeResult,
  PaginationCursor,
} from "./edge-case-probe.js";

export {
  adaptSweBenchDocument,
  adaptSweBenchFile,
  isSweBenchInstanceRecord,
  loadSweBenchRecordsFromFile,
  parseSweBenchRecords,
  sweBenchInstanceToEvalTask,
} from "./external-swebench-adapter.js";
export type {
  SweBenchAdapterOptions,
  SweBenchInstanceRecord,
  SweBenchLoadResult,
} from "./external-swebench-adapter.js";

export {
  DEFAULT_REGRESSION_GATE_THRESHOLDS,
  evaluateRegressionGate,
  renderFailureDistributionMarkdown,
  renderRegressionGateMarkdown,
} from "./gate.js";

export {
  buildReport,
  compareReports,
  renderComparisonMarkdown,
  renderGateReportMarkdown,
  renderMarkdownReport,
  writeJsonReport,
  writeMarkdownReport,
  writeReports,
} from "./report.js";

export {
  createMockReferenceRunner,
  gateCandidateAgainstBaseline,
  runEvalSuite,
  runWithTimeout,
  ESCALATION_CANDIDATE_CAP,
  ESCALATION_TOKEN_BUDGET_CAP,
  accountEscalationRecovery,
  escalateCodingTaskOnFail,
} from "./runner.js";
export type { RunSuiteResult } from "./runner.js";
export type { EscalationAccounting } from "./escalate-on-fail.js";

export {
  createAgentToolLoopEvalRunner,
  createPathAToolLoopEvalRunner,
  createCliRuntimeEvalRunner,
  createClaudeCodeEvalRunner,
  createCodexEvalRunner,
  createRuntimeAdapterEvalRunner,
  createClaudeCodeRuntimeEvalRunner,
  createCodexRuntimeEvalRunner,
  createAcpRuntimeEvalRunner,
  preflightRuntimeAdapter,
  preflightEvalRunnerAlias,
  runRuntimeAdapterEvalTask,
  runtimeAdapterInstallHint,
  createDeepSeekEvalRunner,
  createDeepSeekBaselineEvalRunner,
  createDeepSeekBaselineTools,
  describeDeepSeekBaselineConfig,
  resolveDeepSeekPathCOptions,
  DEEPSEEK_BASELINE_PROFILE,
  createOpenAiCompatibleToolLoopModel,
  createOracleToolLoopModel,
  extractPromptCacheHitTokens,
  resolveDeepSeekConfig,
  resolveOpenAiCompatibleConfig,
  redactSecrets,
  toOpenAiMessages,
  countSystemMessages,
  EVAL_RUNNER_ALIASES,
  EXTERNAL_RUNTIME_EVAL_PROFILES,
  canonicalRunnerId,
  createEvalRunnerByAlias,
  isExternalRuntimeRunnerAlias,
  normalizeRunnerAlias,
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  DEFAULT_DEEPSEEK_MAX_RUN_TOKENS,
  DEFAULT_DEEPSEEK_REASONER_MODEL,
  MissingApiKeyError,
  resolveLiveProviderConfig,
  formatLiveProviderSummary,
  liveProviderKindForAlias,
  missingLiveApiKeyMessage,
  DEFAULT_GROK_BUILD_BASE_URL,
  DEFAULT_GROK_BUILD_MODEL,
} from "./runners/index.js";
export type {
  AgentToolLoopEvalRunnerOptions,
  CliRuntimeEvalRunnerOptions,
  CliRuntimeProfile,
  DeepSeekEvalRunnerOptions,
  DeepSeekBaselineEvalRunnerOptions,
  EvalRunnerAlias,
  EvalTaskResult,
  OpenAiCompatibleModelOptions,
  RuntimeAdapterEvalProfile,
  RuntimeAdapterEvalRunnerOptions,
  ToolLoopEvalModelMode,
  CreateEvalRunnerByAliasOptions,
  LiveProviderConfig,
  LiveProviderKind,
} from "./runners/index.js";

export {
  PATH_C_LIVE_56_SUITE_IDS,
  PATH_C_LIVE_56_TASK_COUNT,
  PATH_C_LIVE_56_SUPPLEMENTAL_LARGE_REPO_TASK_IDS,
  listPathCLive56PrimaryTasks,
  listPathCLive56TaskIds,
  listPathCLive56Tasks,
  validatePathCLive56Manifest,
} from "./path-c-live-56-manifest.js";
export type {
  PathCLive56FixtureIssue,
  PathCLive56ManifestReport,
  PathCLive56SuiteId,
} from "./path-c-live-56-manifest.js";

export {
  X9_FAILURE_MODE_FIXTURES,
  runOfflinePipelineRegression,
  runOfflineProviderReportSchemaParity,
  runOfflineQuotaFailFastPipeline,
  runOfflineSweBenchRoundTripPipeline,
  runOfflineX9FailureToRegressionPipeline,
} from "./offline-pipeline-regression.js";
export type {
  OfflineFailureToRegressionResult,
  OfflinePipelineRegressionReport,
  OfflineProviderSchemaParityResult,
  OfflineQuotaFailFastResult,
  OfflineSweBenchRoundTripResult,
  X9FailureMode,
} from "./offline-pipeline-regression.js";

export {
  compareAbReports,
  computeMcNemarSummary,
  classifyAbTaskOutcome,
  renderAbCompareMarkdown,
  abOutcomeDisplayLabel,
} from "./ab-compare.js";
export type {
  AbCompareReport,
  AbHeadlineMetricPair,
  AbMcNemarSummary,
  AbTaskOutcome,
  AbTaskRow,
} from "./ab-compare.js";

export type {
  EvalRunTelemetry,
  EvalReportTelemetryTotals,
  EvalVerifierMetrics,
} from "./types.js";

export {
  cacheHitRate,
  emptyVerifierMetrics,
  emptyV30CeilingTelemetry,
  formatV30CeilingTelemetryLine,
  hasV30CeilingTelemetry,
  mergeRunTelemetry,
  mergeVerifierMetrics,
  mergeV30CeilingTelemetry,
  telemetryFromToolLoopResult,
  verifierMetricsFromEvents,
  v30CeilingTelemetryFromEvents,
  v30CeilingTelemetryFromLoopStats,
  V30_TOOL_OUTPUT_MARKERS,
} from "./telemetry.js";
export type { V30CeilingTelemetry, X6LiveTelemetry } from "./telemetry.js";

export {
  emptyX6LiveTelemetry,
  extractX6LiveFromTrajectory,
  formatX6LiveTelemetryLine,
  hasX6LiveTelemetry,
  mergeX6LiveTelemetry,
  sumX6LiveTelemetry,
  x6LiveTelemetryFromEvents,
  x6LiveTelemetryFromLoopStats,
  X6_LIVE_TOOL_OUTPUT_MARKERS,
} from "./x6-live-telemetry.js";

export {
  extractV30SignalsFromTrajectory,
  findTrajectoryJsonlFiles,
  formatFailureMinerJson,
  formatFailureMinerMarkdown,
  loadTrajectoriesFromDirectory,
  loadTrajectoriesFromJsonl,
  mineFailurePatterns,
  resolveMinedFailureClass,
} from "./failure-miner.js";
export type {
  FailureMinerCluster,
  FailureMinerReport,
  FailureMinerToolPattern,
  FailureMinerV30Signals,
  MineFailurePatternsOptions,
} from "./failure-miner.js";

export {
  cleanContextCriticTriggersOf,
  v30CeilingTotalsOf,
  x2AdoptionTotalsOf,
  x6LiveTotalsOf,
} from "./ab-compare.js";
export type {
  AbV30CeilingPair,
  AbX2AdoptionPair,
  AbX6LivePair,
} from "./ab-compare.js";

export type { FailureMinerX6LiveSignals } from "./failure-miner.js";

export {
  accumulateX2AdoptionTotals,
  emptyX2AdoptionTelemetry,
  emptyX2AdoptionTotals,
  extractX2AdoptionFromTrajectory,
  formatX2AdoptionTelemetryLine,
  hasX2AdoptionTotals,
  mergeX2AdoptionTelemetry,
  normalizeX2AdoptionTelemetry,
  x2AdoptionFromLoopMetrics,
  x2CachePrefixStableRate,
  x2RepoBootstrapInjectedRate,
  x2RepoBootstrapTokensAvg,
} from "./x2-adoption-telemetry.js";
export type {
  EvalX2AdoptionTelemetry,
  EvalX2AdoptionTotals,
  EvalX3AdoptionTelemetry,
} from "./x2-adoption-telemetry.js";

export {
  evalTaskToCodingTrajectory,
  saveEvalReportTrajectories,
} from "./trajectory-persist.js";
export type { EvalCodingTrajectoryRecord } from "./trajectory-persist.js";
