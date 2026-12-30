/**
 * Standalone autonomous AgentToolLoop coding & general-task engine.
 *
 * Self-contained under `projectos/services/agent-tool-loop/`. Import this
 * module directly — do not wire through the large orchestrator / local-api
 * surfaces unless a later integration thread explicitly asks for it.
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
