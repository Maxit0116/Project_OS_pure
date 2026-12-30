import { readFileSync } from "node:fs";

import type { CapabilityContext } from "../../contracts/tool-policy.js";
import type { ContextPayload } from "../../contracts/context.js";
import type { LoadedProjectOSWorkspace } from "../../persistence/workspace-store.js";
import { resolveContainedPath } from "../../utils/path-containment.js";
import type { ToolResult } from "../../contracts/tool-result.js";
import { queryGitReadOnlyStatus } from "../git-context-service.js";
import type { AssetLibraryService } from "../asset-library/index.js";
import {
  executeAssetHarnessTool,
  type AssetHarnessToolName,
} from "../harness/asset-tools.js";
import {
  assertToolAllowed,
  harnessToolNameFromAgentTool,
} from "../harness/tool-policy.js";

export interface AgentToolContext {
  workspace: LoadedProjectOSWorkspace;
  getNodeContext: (nodeId: string) => Promise<ContextPayload>;
  getFileContext: (path: string) => Promise<ContextPayload>;
  assetLibrary?: AssetLibraryService;
}

export interface AgentToolResult {
  tool: string;
  output: string;
  toolResult?: ToolResult;
}

/**
 * Execute a legacy agent-tools call under Agent Harness ToolPolicy.
 * Callers must supply a server-assembled {@link CapabilityContext}.
 */
export async function runAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  context: AgentToolContext,
  policy: CapabilityContext,
): Promise<AgentToolResult> {
  const stringArg = (key: string): string =>
    typeof args[key] === "string" ? args[key] : "";
  switch (toolName) {
    case "readFile": {
      const targetPath = stringArg("path");
      assertToolAllowed(
        { tool: "read_file", path: targetPath },
        policy,
      );
      return {
        tool: toolName,
        output: readWorkspaceFile(context.workspace, targetPath),
      };
    }
    case "listFiles": {
      assertToolAllowed({ tool: "list_files" }, policy);
      const nodeId = stringArg("nodeId") || undefined;
      return {
        tool: toolName,
        output: listSemanticFiles(context.workspace, nodeId),
      };
    }
    case "git_status": {
      const toolResult = queryGitReadOnlyStatus(
        context.workspace.workspaceRoot,
        policy,
      );
      return { tool: toolName, output: toolResult.summary, toolResult };
    }
    case "getContext": {
      const filePath = stringArg("filePath").trim();
      if (filePath) {
        assertToolAllowed(
          { tool: "get_context", path: filePath },
          policy,
        );
        const fileContext = await context.getFileContext(filePath);
        return { tool: toolName, output: fileContext.rawContextMarkdown };
      }
      const nodeId = stringArg("nodeId").trim();
      if (nodeId) {
        // Node-scoped context has no single path; treat as read-only index access.
        assertToolAllowed({ tool: "list_files" }, policy);
        const nodeContext = await context.getNodeContext(nodeId);
        return { tool: toolName, output: nodeContext.rawContextMarkdown };
      }
      return { tool: toolName, output: "No nodeId or filePath provided." };
    }
    case "asset_search":
    case "asset_get":
    case "asset_install":
    case "asset_capture": {
      const targetPath = stringArg("targetPath").trim();
      assertToolAllowed(
        {
          tool: toolName,
          ...(targetPath ? { path: targetPath } : {}),
        },
        policy,
      );
      const service = context.assetLibrary ?? (await getDefaultAssetLibraryService());
      const res = await executeAssetHarnessTool(
        service,
        context.workspace.workspaceRoot,
        toolName as AssetHarnessToolName,
        args,
      );
      return {
        tool: toolName,
        output: JSON.stringify(res.data, null, 2),
      };
    }
    default: {
      // Unknown legacy names fail closed through Policy.
      assertToolAllowed(
        { tool: harnessToolNameFromAgentTool(toolName) },
        policy,
      );
      return { tool: toolName, output: `Unknown tool: ${toolName}` };
    }
  }
}

let defaultAssetLibraryPromise: Promise<AssetLibraryService> | undefined;
async function getDefaultAssetLibraryService(): Promise<AssetLibraryService> {
  if (!defaultAssetLibraryPromise) {
    defaultAssetLibraryPromise = import("../asset-library/index.js").then(
      ({ AssetLibraryService: Svc }) => new Svc(),
    );
  }
  return defaultAssetLibraryPromise;
}

function readWorkspaceFile(workspace: LoadedProjectOSWorkspace, relativePath: string): string {
  if (!relativePath.trim()) return "readFile requires path";
  const absolute = resolveContainedPath(workspace.workspaceRoot, relativePath);
  return readFileSync(absolute, "utf8");
}

function listSemanticFiles(workspace: LoadedProjectOSWorkspace, nodeId?: string): string {
  const files = workspace.graph.fileIndex
    .filter((entry) => !nodeId || entry.nodeIds.includes(nodeId))
    .map((entry) => entry.path);
  return files.length > 0 ? files.join("\n") : "(no files)";
}
