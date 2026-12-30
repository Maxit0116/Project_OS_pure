import { evaluateToolCall } from "../../harness/tool-policy.js";
import {
  assertWorkspaceRelative,
  walkWorkspaceFiles,
} from "../path-safety.js";
import { policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/");
  let regex = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (ch === "*" && normalized[i + 1] === "*") {
      regex += ".*";
      i += 1;
      if (normalized[i + 1] === "/") i += 1;
      continue;
    }
    if (ch === "*") {
      regex += "[^/]*";
      continue;
    }
    if (ch === "?") {
      regex += "[^/]";
      continue;
    }
    if ("+.^$()[]{}|".includes(ch)) {
      regex += `\\${ch}`;
      continue;
    }
    regex += ch;
  }
  regex += "$";
  return new RegExp(regex);
}

export const globFilesTool: AgentToolDefinition = {
  name: "glob_files",
  description:
    "Find workspace files matching a glob (supports * and **). Results are workspace-scoped.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      pattern: {
        type: "string",
        description: "Glob pattern relative to workspace (e.g. src/**/*.ts)",
      },
      path: {
        type: "string",
        description: "Optional subdirectory to search within",
      },
      maxEntries: {
        type: "integer",
        minimum: 1,
        maximum: 5_000,
        description: "Cap matches (default 500)",
      },
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const decision = evaluateToolCall(
      { tool: "list_files" },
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

    const pattern = typeof args.pattern === "string" ? args.pattern.trim() : "";
    if (!pattern || pattern.includes("\0") || pattern.split(/[\\/]/u).includes("..")) {
      return {
        ok: false,
        isError: true,
        content: "pattern must be a workspace-relative glob without '..'",
      };
    }

    let relativeDir: string | undefined;
    try {
      if (typeof args.path === "string" && args.path.trim()) {
        relativeDir = assertWorkspaceRelative(args.path.trim());
      }
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    const maxEntries =
      typeof args.maxEntries === "number" && args.maxEntries > 0
        ? Math.min(args.maxEntries, 5_000)
        : 500;
    const matcher = globToRegExp(pattern);
    const files = walkWorkspaceFiles({
      workspaceRoot: ctx.workspaceRoot,
      ...(relativeDir ? { relativeDir } : {}),
      maxEntries: 20_000,
    });
    const matches = files.filter((file) => matcher.test(file)).slice(0, maxEntries);
    return {
      ok: true,
      content: matches.length > 0 ? matches.join("\n") : "(no matches)",
      data: {
        pattern,
        count: matches.length,
        truncated: matches.length >= maxEntries,
      },
    };
  },
};
