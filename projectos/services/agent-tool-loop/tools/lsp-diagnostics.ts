import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";
import {
  getBridgeDiagnostics,
  getOrCreateTypeScriptBridge,
} from "../lsp/lsp-tools.js";

const MAX_DIAGNOSTICS = 80;
const MAX_OUTPUT_CHARS = 16_000;

export const lspDiagnosticsTool: AgentToolDefinition = {
  name: "lsp_diagnostics",
  description:
    "Fetch TypeScript syntactic + semantic diagnostics via the in-process " +
    "LanguageService bridge (or an injectable provider). Fast file-scoped " +
    "checks after edits — returns file, line, column, code, message.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      paths: {
        type: "array",
        items: { type: "string" },
        description: "Optional workspace-relative paths to check",
      },
      files: {
        type: "array",
        items: { type: "string" },
        description: "Alias for paths",
      },
    },
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const paths: string[] = [];
    const rawPaths = Array.isArray(args.paths)
      ? args.paths
      : Array.isArray(args.files)
        ? args.files
        : [];
    for (const item of rawPaths) {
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
      if (ctx.lspDiagnostics) {
        const diagnostics = await ctx.lspDiagnostics.getDiagnostics({
          workspaceRoot: ctx.workspaceRoot,
          ...(paths.length > 0 ? { paths } : {}),
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        });
        const capped = diagnostics.slice(0, MAX_DIAGNOSTICS);
        const errors = capped.filter((item) => item.severity === "error");
        const payload = {
          available: true,
          count: capped.length,
          errorCount: errors.length,
          truncated: diagnostics.length > capped.length,
          diagnostics: capped,
        };
        let content = JSON.stringify(payload, null, 2);
        if (content.length > MAX_OUTPUT_CHARS) {
          content = `${content.slice(0, MAX_OUTPUT_CHARS)}\n…[truncated]`;
        }
        return {
          ok: true,
          content,
          data: {
            count: capped.length,
            errorCount: errors.length,
            diagnostics: capped,
          },
        };
      }

      const bridge =
        ctx.typescriptBridge ?? getOrCreateTypeScriptBridge(ctx.workspaceRoot);
      if (!bridge.available) {
        const payload = {
          available: false,
          reason:
            bridge.reasonUnavailable ??
            "TypeScript LanguageService is not available for this workspace",
          count: 0,
          errorCount: 0,
          diagnostics: [] as const,
        };
        return {
          ok: true,
          content: JSON.stringify(payload, null, 2),
          data: {
            count: 0,
            errorCount: 0,
            diagnostics: [],
          },
        };
      }

      const diagnostics = await getBridgeDiagnostics({
        workspaceRoot: ctx.workspaceRoot,
        ...(paths.length > 0 ? { paths } : {}),
        bridge,
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });

      const capped = diagnostics.slice(0, MAX_DIAGNOSTICS);
      const errors = capped.filter((item) => item.severity === "error");
      const payload = {
        available: true,
        count: capped.length,
        errorCount: errors.length,
        truncated: diagnostics.length > capped.length,
        diagnostics: capped,
      };
      let content = JSON.stringify(payload, null, 2);
      if (content.length > MAX_OUTPUT_CHARS) {
        content = `${content.slice(0, MAX_OUTPUT_CHARS)}\n…[truncated]`;
      }
      return {
        ok: true,
        content,
        data: {
          count: capped.length,
          errorCount: errors.length,
          diagnostics: capped,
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
