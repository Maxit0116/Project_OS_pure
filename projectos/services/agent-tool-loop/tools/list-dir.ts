import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";

import { evaluateToolCall } from "../../harness/tool-policy.js";
import { assertWorkspaceRelative, resolveWorkspaceFile } from "../path-safety.js";
import { policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

export const listDirTool: AgentToolDefinition = {
  name: "list_dir",
  description:
    "List entries in a workspace directory (files and subdirectories). Paths are workspace-relative.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "Workspace-relative directory (default: workspace root)",
      },
      maxEntries: {
        type: "integer",
        minimum: 1,
        maximum: 5_000,
        description: "Cap listed entries (default 500)",
      },
    },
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

    const rawPath = typeof args.path === "string" ? args.path.trim() : "";
    let relativeDir = "";
    try {
      if (rawPath && rawPath !== ".") {
        relativeDir = assertWorkspaceRelative(rawPath);
      }
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    try {
      const root = realpathSync(ctx.workspaceRoot);
      const absolute = relativeDir
        ? resolveWorkspaceFile(ctx.workspaceRoot, relativeDir)
        : root;
      if (!existsSync(absolute)) {
        return {
          ok: false,
          isError: true,
          content: `Directory not found: '${relativeDir || "."}'`,
        };
      }
      const stats = lstatSync(absolute);
      if (!stats.isDirectory() || stats.isSymbolicLink()) {
        return {
          ok: false,
          isError: true,
          content: `Not a directory: '${relativeDir || "."}'`,
        };
      }
      const maxEntries =
        typeof args.maxEntries === "number" && args.maxEntries > 0
          ? Math.min(args.maxEntries, 5_000)
          : 500;
      const all = readdirSync(absolute, { withFileTypes: true }).filter(
        (entry) => entry.name !== "." && entry.name !== "..",
      );
      const entries = all
        .slice(0, maxEntries)
        .map((entry) => {
          const name = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
          return entry.isDirectory() ? `${name}/` : name;
        })
        .sort((a, b) => a.localeCompare(b));
      return {
        ok: true,
        content: entries.length > 0 ? entries.join("\n") : "(empty)",
        data: {
          path: relativeDir || ".",
          count: entries.length,
          truncated: all.length > maxEntries,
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
