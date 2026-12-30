import {
  graphCallersForFile,
  graphFileFacts,
  graphLookupSymbols,
  graphSymbolsInFile,
} from "../../code-graph/adapter.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

export const codegraphQueryTool: AgentToolDefinition = {
  name: "codegraph_query",
  description:
    "Read-only CodeGraph query (symbol lookup, symbols in file, callers/callees, file facts).",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["lookup", "symbols_in_file", "callers", "callees", "file_facts"],
      },
      name: { type: "string", description: "Symbol name (for lookup)" },
      path: { type: "string", description: "Workspace-relative file path" },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
    required: ["kind"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const kind = typeof args.kind === "string" ? args.kind : "";
    let relativePath: string | undefined;
    try {
      if (typeof args.path === "string" && args.path.trim()) {
        relativePath = assertWorkspaceRelative(args.path.trim());
      }
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    if (relativePath) {
      const decision = evaluateCodingToolCall(
        { tool: "get_context", path: relativePath },
        ctx.policy,
        { rules: ctx.permissionRules },
      );
      if (decision.decision !== "allow") {
        return {
          ok: false,
          isError: true,
          content: policyErrorContent(decision),
          data: { decision: decision.decision, reason: decision.reason },
        };
      }
    }

    try {
      if (ctx.codeGraph) {
        const data = await ctx.codeGraph.query({
          workspaceRoot: ctx.workspaceRoot,
          kind: kind as
            | "lookup"
            | "symbols_in_file"
            | "callers"
            | "callees"
            | "file_facts",
          ...(typeof args.name === "string" ? { name: args.name } : {}),
          ...(relativePath ? { path: relativePath } : {}),
          ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
        });
        return {
          ok: true,
          content: JSON.stringify(data, null, 2),
          data: { kind, result: data },
        };
      }

      let data: unknown;
      switch (kind) {
        case "lookup": {
          const name = typeof args.name === "string" ? args.name.trim() : "";
          if (!name) {
            return { ok: false, isError: true, content: "lookup requires name" };
          }
          data = graphLookupSymbols({
            workspaceRoot: ctx.workspaceRoot,
            name,
            exportedOnly: false,
          });
          break;
        }
        case "symbols_in_file": {
          if (!relativePath) {
            return {
              ok: false,
              isError: true,
              content: "symbols_in_file requires path",
            };
          }
          data = graphSymbolsInFile({
            workspaceRoot: ctx.workspaceRoot,
            path: relativePath,
            exportedOnly: false,
          });
          break;
        }
        case "callers": {
          if (!relativePath) {
            return { ok: false, isError: true, content: "callers requires path" };
          }
          data = {
            callers: graphCallersForFile({
              workspaceRoot: ctx.workspaceRoot,
              path: relativePath,
              limit: typeof args.limit === "number" ? args.limit : 12,
            }),
          };
          break;
        }
        case "callees":
        case "file_facts": {
          if (!relativePath) {
            return {
              ok: false,
              isError: true,
              content: `${kind} requires path`,
            };
          }
          const facts = graphFileFacts({
            workspaceRoot: ctx.workspaceRoot,
            path: relativePath,
          });
          data =
            kind === "callees"
              ? { callees: facts?.callees ?? [] }
              : facts;
          break;
        }
        default:
          return {
            ok: false,
            isError: true,
            content: `Unknown codegraph_query kind '${kind}'`,
          };
      }

      return {
        ok: true,
        content: JSON.stringify(data ?? { available: false }, null, 2),
        data: { kind, result: data },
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
