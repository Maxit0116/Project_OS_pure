import type { AgentToolDefinition, McpToolBridge } from "./types.js";
import {
  DEFAULT_AGENT_TOOL_PROFILE,
  resolveAgentToolProfile,
  type AgentToolProfile,
} from "./tool-profile.js";
import {
  lspDefinitionTool,
  lspReferencesTool,
  lspTypeInfoTool,
} from "./lsp/index.js";
import {
  applyMultiFilePatchTool,
  bashTool,
  codegraphQueryTool,
  codeIntelTool,
  editFilePatchTool,
  editFileTool,
  editPatchTool,
  globFilesTool,
  globTool,
  grepSearchTool,
  grepTool,
  listDirTool,
  lspDiagnosticsTool,
  mcpDispatchTool,
  readFileTool,
  refactorSymbolTool,
  runDiagnosticsTool,
  runShellTool,
  selectImpactedTestsTool,
  writeFileTool,
  buildMcpBridgeTools,
} from "./tools/index.js";

/**
 * Legacy full builtin surface (~17 tools). Kept as the named-export default so
 * existing unit tests that call `createBuiltinTools()` without a profile stay
 * green. AgentToolLoop coding sessions default to {@link createGoldenTools}.
 */
export function createBuiltinTools(): AgentToolDefinition[] {
  return createToolsForProfile("full");
}

/** The ≤7 orthogonal golden primitives (+ no advanced packs). */
export function createGoldenTools(): AgentToolDefinition[] {
  return [
    readFileTool,
    editFileTool,
    writeFileTool,
    globTool,
    grepTool,
    bashTool,
    codeIntelTool,
  ];
}

/** Full advanced / legacy surface used by `toolProfile: "full"`. */
export function createFullBuiltinTools(): AgentToolDefinition[] {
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
    mcpDispatchTool, // registered as `mcp_tools`
  ];
}

export function createToolsForProfile(
  profile: AgentToolProfile = DEFAULT_AGENT_TOOL_PROFILE,
): AgentToolDefinition[] {
  const resolved = resolveAgentToolProfile(profile);
  return resolved === "golden" ? createGoldenTools() : createFullBuiltinTools();
}

export async function createBuiltinToolsWithMcp(
  bridge?: McpToolBridge,
  profile: AgentToolProfile = "full",
): Promise<AgentToolDefinition[]> {
  const builtins = createToolsForProfile(profile);
  if (!bridge) return builtins;
  // MCP expansions only attach to the full profile so golden stays lean.
  if (resolveAgentToolProfile(profile) !== "full") return builtins;
  const mcpTools = await buildMcpBridgeTools(bridge);
  return [...builtins, ...mcpTools];
}
