import { readFileSync } from "node:fs";

import {
  assertWorkspaceRelative,
  pathWithinAllowed,
  resolveWorkspaceFile,
  walkWorkspaceFiles,
} from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

const DEFAULT_MAX_MATCHES = 50;
const MAX_FILE_BYTES = 1_000_000;

export const grepSearchTool: AgentToolDefinition = {
  name: "grep_search",
  description:
    "Search workspace file contents for a regex/string. Safe, workspace-scoped, bounded results.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "JS regex source or literal string" },
      path: {
        type: "string",
        description: "Optional file or directory to scope the search",
      },
      literal: {
        type: "boolean",
        description: "When true, treat pattern as a literal string (default false)",
      },
      caseInsensitive: {
        type: "boolean",
        description: "Case-insensitive search (default false)",
      },
      maxMatches: {
        type: "integer",
        minimum: 1,
        maximum: 500,
        description: `Max matches to return (default ${DEFAULT_MAX_MATCHES})`,
      },
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const pattern = typeof args.pattern === "string" ? args.pattern : "";
    if (!pattern) {
      return { ok: false, isError: true, content: "pattern is required" };
    }

    let scopePath: string | undefined;
    try {
      if (typeof args.path === "string" && args.path.trim()) {
        scopePath = assertWorkspaceRelative(args.path.trim());
      }
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    // Prefer grep_workspace when permissions allow; otherwise search only ACL paths.
    const grepDecision = evaluateCodingToolCall(
      {
        tool: "grep_workspace",
        ...(scopePath ? { path: scopePath } : { paths: [...ctx.policy.allowedReadPaths] }),
      },
      ctx.policy,
      { rules: ctx.permissionRules },
    );

    const restrictedToAcl = grepDecision.decision !== "allow";
    if (restrictedToAcl && ctx.policy.allowedReadPaths.length === 0) {
      return {
        ok: false,
        isError: true,
        content: policyErrorContent(grepDecision),
        data: { decision: grepDecision.decision, reason: grepDecision.reason },
      };
    }

    let regex: RegExp;
    try {
      const flags = args.caseInsensitive === true ? "iu" : "u";
      regex =
        args.literal === true
          ? new RegExp(escapeRegExp(pattern), flags)
          : new RegExp(pattern, flags);
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: `Invalid regex: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const maxMatches =
      typeof args.maxMatches === "number" && args.maxMatches > 0
        ? Math.min(args.maxMatches, 500)
        : DEFAULT_MAX_MATCHES;

    const files = walkWorkspaceFiles({
      workspaceRoot: ctx.workspaceRoot,
      ...(scopePath ? { relativeDir: scopePath } : {}),
      maxEntries: 10_000,
    }).filter((file) => {
      if (!restrictedToAcl) return true;
      return pathWithinAllowed(file, ctx.policy.allowedReadPaths);
    });

    const hits: Array<{ path: string; line: number; preview: string }> = [];
    let truncated = false;
    for (const file of files) {
      if (hits.length >= maxMatches) {
        truncated = true;
        break;
      }
      try {
        const absolute = resolveWorkspaceFile(ctx.workspaceRoot, file);
        const bytes = readFileSync(absolute);
        if (bytes.byteLength > MAX_FILE_BYTES) continue;
        const text = bytes.toString("utf8");
        if (text.includes("\0")) continue;
        const lines = text.split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          if (hits.length >= maxMatches) {
            truncated = true;
            break;
          }
          const line = lines[i]!;
          if (!regex.test(line)) continue;
          regex.lastIndex = 0;
          hits.push({
            path: file,
            line: i + 1,
            preview: line.slice(0, 240),
          });
        }
      } catch {
        // Skip unreadable / escaped paths.
      }
    }

    return {
      ok: true,
      content:
        hits.length > 0
          ? hits.map((hit) => `${hit.path}:${hit.line}:${hit.preview}`).join("\n")
          : "(no matches)",
      data: {
        count: hits.length,
        truncated,
        restrictedToAcl,
      },
    };
  },
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
