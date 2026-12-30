/**
 * Standalone autonomous AgentToolLoop coding & general-task engine.
 *
 * Self-contained under `projectos/services/agent-tool-loop/`. Product wiring
 * lives in `agent-orchestrator/tool-loop-executor.ts` + LocalApi (selectable
 * `tool-loop` runtime). Import tools/loop APIs from this module directly.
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
  runShellTool,
  codegraphQueryTool,
  lspDiagnosticsTool,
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
