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
  runDiagnosticsTool,
  parseTscDiagnostics,
  parseVitestDiagnostics,
  summarizeDiagnostics,
  runIncrementalDiagnostics,
  runShellTool,
  codegraphQueryTool,
  lspDiagnosticsTool,
} from "./tools/index.js";
export type {
  StructuredDiagnostic,
  DiagnosticsCommandResult,
  DiagnosticsCommandRunner,
} from "./tools/index.js";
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
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentLoopMessage,
  AgentToolLoopModel,
  AgentToolLoopBudget,
  AgentToolLoopOptions,
  AgentToolLoopTurnRecord,
  AgentToolLoopResult,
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
