import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

export const lspDiagnosticsTool: AgentToolDefinition = {
  name: "lsp_diagnostics",
  description:
    "Fetch TypeScript/LSP diagnostics via an injectable provider and feed them back after edits.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      paths: {
        type: "array",
        items: { type: "string" },
        description: "Optional workspace-relative paths to check",
      },
    },
    additionalProperties: false,
  },
  async execute(args, ctx) {
    if (!ctx.lspDiagnostics) {
      return {
        ok: false,
        isError: true,
        content:
          "lsp_diagnostics provider is not configured for this AgentToolLoop run",
      };
    }

    const paths: string[] = [];
    if (Array.isArray(args.paths)) {
      for (const item of args.paths) {
        if (typeof item !== "string") continue;
        try {
          paths.push(assertWorkspaceRelative(item));
        } catch (error) {
          return {
            ok: false,
            isError: true,
            content: error instanceof Error ? error.message : String(error),
          };
        }
      }
    }

    for (const path of paths) {
      const decision = evaluateCodingToolCall(
        { tool: "get_context", path },
        ctx.policy,
        { rules: ctx.permissionRules },
      );
      if (decision.decision !== "allow") {
        return {
          ok: false,
          isError: true,
          content: policyErrorContent(decision),
          data: { decision: decision.decision, reason: decision.reason, path },
        };
      }
    }

    try {
      const diagnostics = await ctx.lspDiagnostics.getDiagnostics({
        workspaceRoot: ctx.workspaceRoot,
        ...(paths.length > 0 ? { paths } : {}),
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
      const errors = diagnostics.filter((item) => item.severity === "error");
      return {
        ok: true,
        content: JSON.stringify(
          {
            count: diagnostics.length,
            errorCount: errors.length,
            diagnostics,
          },
          null,
          2,
        ),
        data: {
          count: diagnostics.length,
          errorCount: errors.length,
          diagnostics,
        },
      };
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }
  },
};
