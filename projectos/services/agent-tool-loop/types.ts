import type { CapabilityContext, ToolPermissionRule } from "../../contracts/tool-policy.js";
import type { AgentRunEvent } from "../../contracts/events.js";
import type { ModelToolCall, ModelToolDefinition } from "../../contracts/model-gateway.js";

/** Built-in coding / general-task tool names. */
export const AGENT_TOOL_LOOP_BUILTIN_NAMES = [
  "read_file",
  "list_dir",
  "glob_files",
  "grep_search",
  "edit_patch",
  "edit_file_patch",
  "run_shell",
  "codegraph_query",
  "lsp_diagnostics",
  "run_diagnostics",
] as const;

export type AgentToolLoopBuiltinName = (typeof AGENT_TOOL_LOOP_BUILTIN_NAMES)[number];

export type AgentToolLoopEvent =
  | {
      kind: "turn_started";
      turn: number;
      timestamp: string;
    }
  | {
      kind: "turn_completed";
      turn: number;
      timestamp: string;
      latencyMs: number;
      finishReason?: string;
    }
  | {
      kind: "tool_call";
      turn: number;
      callId: string;
      toolName: string;
      arguments: Record<string, unknown>;
      timestamp: string;
    }
  | {
      kind: "tool_result";
      turn: number;
      callId: string;
      toolName: string;
      ok: boolean;
      durationMs: number;
      content: string;
      isError?: boolean;
      timestamp: string;
      /** Optional structured payload (stdout/stderr, diffs, diagnostics). */
      data?: Record<string, unknown>;
    }
  | {
      kind: "file_diff";
      turn: number;
      callId: string;
      path: string;
      beforeSha256?: string;
      afterSha256?: string;
      diff: string;
      backupId?: string;
      timestamp: string;
    }
  | {
      kind: "verification";
      turn: number;
      callId: string;
      ok: boolean;
      summary: string;
      exitCode?: number | null;
      durationMs?: number;
      timestamp: string;
    }
  | {
      kind: "run_event";
      event: AgentRunEvent;
    }
  | {
      kind: "budget";
      reason: "max_turns" | "wall_clock" | "token_budget" | "aborted" | "completed";
      detail: string;
      timestamp: string;
    };

export interface AgentToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AgentToolCallResult {
  callId: string;
  toolName: string;
  ok: boolean;
  content: string;
  isError?: boolean;
  durationMs: number;
  data?: Record<string, unknown>;
  fileDiffs?: AgentFileDiffRecord[];
  verification?: AgentVerificationRecord;
}

export interface AgentFileDiffRecord {
  path: string;
  beforeSha256?: string;
  afterSha256?: string;
  diff: string;
  backupId?: string;
}

export interface AgentVerificationRecord {
  ok: boolean;
  summary: string;
  exitCode?: number | null;
  durationMs?: number;
  stdout?: string;
  stderr?: string;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** When true, the loop may run this tool in parallel with other read-only tools. */
  readOnly: boolean;
  execute: (
    args: Record<string, unknown>,
    ctx: AgentToolExecutionContext,
  ) => Promise<AgentToolExecutionOutput>;
}

export interface AgentToolExecutionOutput {
  content: string;
  ok?: boolean;
  isError?: boolean;
  data?: Record<string, unknown>;
  fileDiffs?: AgentFileDiffRecord[];
  verification?: AgentVerificationRecord;
}

export interface AgentToolExecutionContext {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  nodeId: string;
  projectOSRoot: string;
  policy: CapabilityContext;
  permissionRules: readonly ToolPermissionRule[];
  signal?: AbortSignal;
  /** Optional Seatbelt / soft-sandbox ask already resolved for this run. */
  sandboxApprovalResolved?: boolean;
  policyAskResolved?: boolean;
  auditDirectory?: string;
  lspDiagnostics?: LspDiagnosticsProvider;
  mcpBridge?: McpToolBridge;
  codeGraph?: CodeGraphQueryProvider;
}

export interface LspDiagnostic {
  path: string;
  line: number;
  column?: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  source?: string;
  code?: string | number;
}

export interface LspDiagnosticsProvider {
  getDiagnostics(input: {
    workspaceRoot: string;
    paths?: readonly string[];
    signal?: AbortSignal;
  }): Promise<readonly LspDiagnostic[]>;
}

export interface CodeGraphQueryProvider {
  query(input: {
    workspaceRoot: string;
    kind: "lookup" | "symbols_in_file" | "callers" | "callees" | "file_facts";
    name?: string;
    path?: string;
    limit?: number;
  }): Promise<unknown>;
}

export interface McpToolBridge {
  listTools(): Promise<readonly ModelToolDefinition[]>;
  executeTool(input: {
    name: string;
    arguments: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<{ content: string; isError?: boolean }>;
}

export interface AgentModelTurnRequest {
  turn: number;
  systemPrompt: string;
  userPrompt: string;
  messages: AgentLoopMessage[];
  tools: ModelToolDefinition[];
  signal?: AbortSignal;
}

export interface AgentModelTurnResponse {
  output: string;
  toolCalls?: AgentToolCallRequest[];
  finishReason?: string;
  usage?: { inputTokens: number; outputTokens: number };
}

export type AgentLoopMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AgentToolCallRequest[] }
  | { role: "tool"; toolCallId: string; content: string; isError?: boolean };

export interface AgentToolLoopModel {
  completeTurn(request: AgentModelTurnRequest): Promise<AgentModelTurnResponse>;
}

export interface AgentToolLoopBudget {
  maxTurns?: number;
  maxWallClockMs?: number;
  maxTokens?: number;
  maxToolCalls?: number;
}

export interface AgentToolLoopOptions {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  /** Semantic / ownership node used for recoverable write authorizations. */
  nodeId?: string;
  projectOSRoot?: string;
  systemPrompt?: string;
  userPrompt: string;
  model: AgentToolLoopModel;
  policy: CapabilityContext;
  permissionRules?: readonly ToolPermissionRule[];
  tools?: AgentToolDefinition[];
  budget?: AgentToolLoopBudget;
  signal?: AbortSignal;
  sandboxApprovalResolved?: boolean;
  policyAskResolved?: boolean;
  auditDirectory?: string;
  lspDiagnostics?: LspDiagnosticsProvider;
  mcpBridge?: McpToolBridge;
  codeGraph?: CodeGraphQueryProvider;
  onEvent?: (event: AgentToolLoopEvent) => void;
  /**
   * When true (default), built-in coding tools are registered automatically.
   * Custom `tools` are merged on top (same name replaces builtin).
   */
  includeBuiltins?: boolean;
}

export interface AgentToolLoopTurnRecord {
  turn: number;
  startedAt: string;
  completedAt: string;
  latencyMs: number;
  assistantOutput: string;
  finishReason?: string;
  usage?: { inputTokens: number; outputTokens: number };
  toolCalls: AgentToolCallResult[];
  fileDiffs: AgentFileDiffRecord[];
  verifications: AgentVerificationRecord[];
}

export interface AgentToolLoopResult {
  runId: string;
  projectId: string;
  workspaceRoot: string;
  status: "completed" | "budget_exhausted" | "aborted" | "failed";
  finalOutput: string;
  turns: AgentToolLoopTurnRecord[];
  events: AgentToolLoopEvent[];
  fileDiffs: AgentFileDiffRecord[];
  verifications: AgentVerificationRecord[];
  usage: { inputTokens: number; outputTokens: number; toolCalls: number };
  startedAt: string;
  completedAt: string;
  durationMs: number;
  stopReason: string;
  error?: string;
}

export type { ModelToolCall, ModelToolDefinition, CapabilityContext, ToolPermissionRule };
