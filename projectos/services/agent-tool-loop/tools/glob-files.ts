import { evaluateToolCall } from "../../harness/tool-policy.js";
import {
  isLivePathIgnored,
  parseIncludeIgnoredFlag,
  resolveLiveIgnoreMatcher,
} from "../file-safety.js";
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
    } else {
      regex += ch;
    }
  }
  regex += "$";
  return new RegExp(regex);
}

async function executeGlob(
  args: Record<string, unknown>,
  ctx: Parameters<AgentToolDefinition["execute"]>[1],
): Promise<Awaited<ReturnType<AgentToolDefinition["execute"]>>> {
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
  if (
    !pattern ||
    pattern.includes("\0") ||
    pattern.split(/[\\/]/u).includes("..")
  ) {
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

  const includeIgnored = parseIncludeIgnoredFlag(args);
  const matcher = resolveLiveIgnoreMatcher(ctx.workspaceRoot, {
    includeIgnored,
  });

  const maxEntries =
    typeof args.maxEntries === "number" && args.maxEntries > 0
      ? Math.min(args.maxEntries, 5_000)
      : 500;
  const matcherRe = globToRegExp(pattern);
  const files = walkWorkspaceFiles({
    workspaceRoot: ctx.workspaceRoot,
    ...(relativeDir ? { relativeDir } : {}),
    maxEntries: 20_000,
  });
  const matches = files
    .filter((file) => matcherRe.test(file))
    .filter((file) => !isLivePathIgnored(matcher, file, { isDirectory: false }))
    .slice(0, maxEntries);
  return {
    ok: true,
    content: matches.length > 0 ? matches.join("\n") : "(no matches)",
    data: {
      pattern,
      count: matches.length,
      truncated: matches.length >= maxEntries,
      includeIgnored,
    },
  };
}

const INCLUDE_IGNORED_PROP = {
  type: "boolean",
  description:
    "Opt-out: include gitignored / .projectosignore / default-secret paths",
} as const;

export const globFilesTool: AgentToolDefinition = {
  name: "glob_files",
  description:
    "Find workspace files by glob (* and **). Honors .gitignore, " +
    ".projectosignore, and default secret exclusions (.env*, *.pem, *.key, " +
    "id_rsa*). Pass include_ignored=true to opt out.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      pattern: {
        type: "string",
        description: "Glob (e.g. src/**/*.ts)",
      },
      path: {
        type: "string",
        description: "Optional subdirectory",
      },
      maxEntries: {
        type: "integer",
        minimum: 1,
        maximum: 5_000,
        description: "Match cap (default 500)",
      },
      include_ignored: INCLUDE_IGNORED_PROP,
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  execute: executeGlob,
};

/** Golden-profile alias of glob_files. */
export const globTool: AgentToolDefinition = {
  ...globFilesTool,
  name: "glob",
  description:
    "Fast file pattern discovery (* and **). Honors ignore/secret exclusions; " +
    "pass include_ignored=true to opt out.",
};
