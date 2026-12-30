import type {
  CapabilityContext,
  PolicyDecision,
  ToolCallRequest,
  ToolPermissionRule,
} from "../../contracts/tool-policy.js";
import { evaluateToolCall } from "../harness/tool-policy.js";
import { normalizeWorkspaceRelative, pathWithinAllowed } from "./path-safety.js";

/**
 * ToolPolicy wrapper for the coding loop.
 *
 * Harness H0 uses exact path allow-lists. The autonomous coding loop also
 * accepts directory-prefix ACL entries (e.g. `src/` covers `src/a.ts`) so a
 * model can explore within an authorized tree without pre-listing every file.
 */
export function evaluateCodingToolCall(
  request: ToolCallRequest,
  context: CapabilityContext,
  options: { rules?: readonly ToolPermissionRule[] } = {},
): PolicyDecision {
  const decision = evaluateToolCall(request, context, options);
  if (decision.decision === "allow") return decision;

  const paths = [
    ...(request.path ? [request.path] : []),
    ...(request.paths ?? []),
  ].map(normalizeWorkspaceRelative);

  if (paths.length === 0) return decision;

  const writeTools = new Set(["generate_diff", "apply_diff", "asset_install", "asset_capture"]);
  const readTools = new Set(["read_file", "get_context", "grep_workspace"]);

  if (writeTools.has(request.tool)) {
    if (!context.writeCapability) return decision;
    if (!paths.every((path) => pathWithinAllowed(path, context.allowedWritePaths))) {
      return decision;
    }
    return {
      decision: "allow",
      tool: request.tool,
      reason: `Write authorized via directory-prefix ACL for ${paths.length} path(s)`,
    };
  }

  if (readTools.has(request.tool)) {
    if (!paths.every((path) => pathWithinAllowed(path, context.allowedReadPaths))) {
      return decision;
    }
    return {
      decision: "allow",
      tool: request.tool,
      reason: `Read authorized via directory-prefix ACL for ${paths.length} path(s)`,
    };
  }

  return decision;
}

export function policyErrorContent(decision: PolicyDecision): string {
  return `tool_policy_${decision.decision}: ${decision.reason}`;
}
