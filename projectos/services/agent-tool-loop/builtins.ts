import type { AgentToolDefinition, McpToolBridge } from "./types.js";
import {
  lspDefinitionTool,
  lspReferencesTool,
  lspTypeInfoTool,
} from "./lsp/index.js";
import {
  applyMultiFilePatchTool,
  codegraphQueryTool,
  editFilePatchTool,
  editPatchTool,
  globFilesTool,
  grepSearchTool,
  listDirTool,
  lspDiagnosticsTool,
  mcpDispatchTool,
  readFileTool,
  refactorSymbolTool,
  runDiagnosticsTool,
  runShellTool,
  selectImpactedTestsTool,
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
    editFilePatchTool,
    applyMultiFilePatchTool,
    refactorSymbolTool,
    runShellTool,
    codegraphQueryTool,
    lspDefinitionTool,
    lspReferencesTool,
    lspTypeInfoTool,
    lspDiagnosticsTool,
    runDiagnosticsTool,
    selectImpactedTestsTool,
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
