import type { AgentToolDefinition, McpToolBridge } from "./types.js";
import {
  codegraphQueryTool,
  editPatchTool,
  globFilesTool,
  grepSearchTool,
  listDirTool,
  lspDiagnosticsTool,
  mcpDispatchTool,
  readFileTool,
  runShellTool,
  buildMcpBridgeTools,
} from "./tools/index.js";

/** First-class coding & general-task built-ins (excluding dynamic MCP expansions). */
export function createBuiltinTools(): AgentToolDefinition[] {
  return [
    readFileTool,
    listDirTool,
    globFilesTool,
    grepSearchTool,
    editPatchTool,
    runShellTool,
    codegraphQueryTool,
    lspDiagnosticsTool,
    mcpDispatchTool,
  ];
}

export async function createBuiltinToolsWithMcp(
  bridge?: McpToolBridge,
): Promise<AgentToolDefinition[]> {
  const builtins = createBuiltinTools();
  if (!bridge) return builtins;
  const mcpTools = await buildMcpBridgeTools(bridge);
  return [...builtins, ...mcpTools];
}
