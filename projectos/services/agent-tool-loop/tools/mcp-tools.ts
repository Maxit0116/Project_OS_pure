import { evaluateToolCall } from "../../harness/tool-policy.js";
import { parseMcpToolName } from "../../mcp/mcp-names.js";
import { policyErrorContent } from "../policy.js";
import type {
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolExecutionOutput,
  McpToolBridge,
} from "../types.js";

/**
 * Dynamic MCP bridge: each allowed MCP tool is exposed under its qualified
 * `mcp:server:tool` name. Deny-by-default ToolPolicy still applies at call time.
 */
export async function buildMcpBridgeTools(
  bridge: McpToolBridge,
): Promise<AgentToolDefinition[]> {
  const listed = await bridge.listTools();
  return listed.map((modelTool) => {
    const name = modelTool.function.name;
    return {
      name,
      description:
        modelTool.function.description ??
        `MCP tool ${name} (deny-by-default ToolPolicy)`,
      readOnly: false,
      parameters: modelTool.function.parameters,
      async execute(args, ctx) {
        return executeMcpTool(name, args, ctx);
      },
    } satisfies AgentToolDefinition;
  });
}

export async function executeMcpTool(
  qualifiedName: string,
  args: Record<string, unknown>,
  ctx: AgentToolExecutionContext,
): Promise<AgentToolExecutionOutput> {
  if (!ctx.mcpBridge) {
    return {
      ok: false,
      isError: true,
      content: "MCP bridge is not configured for this AgentToolLoop run",
    };
  }

  const parsed = parseMcpToolName(qualifiedName);
  if (!parsed) {
    return {
      ok: false,
      isError: true,
      content: `Invalid MCP tool name '${qualifiedName}'`,
    };
  }

  const decision = evaluateToolCall(
    { tool: "mcp_tool", match: qualifiedName },
    ctx.policy,
    { rules: ctx.permissionRules },
  );
  if (decision.decision !== "allow") {
    return {
      ok: false,
      isError: true,
      content: policyErrorContent(decision),
      data: {
        decision: decision.decision,
        reason: decision.reason,
        serverId: parsed.serverId,
        toolName: parsed.toolName,
      },
    };
  }

  try {
    const result = await ctx.mcpBridge.executeTool({
      name: qualifiedName,
      arguments: args,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    return {
      ok: !result.isError,
      isError: result.isError,
      content: result.content,
      data: {
        serverId: parsed.serverId,
        toolName: parsed.toolName,
      },
    };
  } catch (error) {
    return {
      ok: false,
      isError: true,
      content: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Catch-all dispatcher tool when the model calls an unregistered mcp:* name. */
export const mcpDispatchTool: AgentToolDefinition = {
  name: "mcp_tools",
  description:
    "Invoke an external MCP tool by qualified name (mcp:server:tool). " +
    "Subject to deny-by-default ToolPolicy permissions.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "Qualified MCP tool name (mcp:serverId:toolName)",
      },
      arguments: {
        type: "object",
        description: "Tool arguments object",
      },
    },
    required: ["name"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const name = typeof args.name === "string" ? args.name : "";
    const toolArgs =
      args.arguments &&
      typeof args.arguments === "object" &&
      !Array.isArray(args.arguments)
        ? (args.arguments as Record<string, unknown>)
        : {};
    return executeMcpTool(name, toolArgs, ctx);
  },
};
