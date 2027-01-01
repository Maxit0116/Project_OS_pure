import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";

import { evaluateToolCall } from "../../harness/tool-policy.js";
import {
  isLivePathIgnored,
  parseIncludeIgnoredFlag,
  resolveLiveIgnoreMatcher,
} from "../file-safety.js";
import { assertWorkspaceRelative, resolveWorkspaceFile } from "../path-safety.js";
import { policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

export const listDirTool: AgentToolDefinition = {
  name: "list_dir",
  description:
    "List a workspace directory (files + subdirs). Honors .gitignore, " +
    ".projectosignore, and default secret exclusions; pass include_ignored=true " +
    "to opt out.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "Directory (default: root)",
      },
      maxEntries: {
        type: "integer",
        minimum: 1,
        maximum: 5_000,
        description: "Entry cap (default 500)",
      },
      include_ignored: {
        type: "boolean",
        description:
          "Opt-out: include gitignored / .projectosignore / default-secret paths",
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

    const includeIgnored = parseIncludeIgnoredFlag(args);
    const matcher = resolveLiveIgnoreMatcher(ctx.workspaceRoot, {
      includeIgnored,
    });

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
      const visible = all.filter((entry) => {
        const name = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
        return !isLivePathIgnored(matcher, name, {
          isDirectory: entry.isDirectory(),
        });
      });
      const entries = visible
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
          truncated: visible.length > maxEntries,
          includeIgnored,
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
