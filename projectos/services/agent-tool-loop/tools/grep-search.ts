import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  isLivePathIgnored,
  parseIncludeIgnoredFlag,
  resolveLiveIgnoreMatcher,
  type WorkspaceIgnoreMatcher,
} from "../file-safety.js";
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

type GrepHit = { path: string; line: number; preview: string };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function resolveRgBinary(): string | null {
  const candidates = ["rg", "/exec-daemon/rg", "/usr/bin/rg", "/bin/rg"];
  for (const candidate of candidates) {
    try {
      const probe = spawnSync(candidate, ["--version"], {
        encoding: "utf8",
        timeout: 2_000,
      });
      if (probe.status === 0) return candidate;
    } catch {
      // try next
    }
  }
  return null;
}

function parseRgOutput(
  stdout: string,
  maxMatches: number,
): { hits: GrepHit[]; truncated: boolean } {
  const hits: GrepHit[] = [];
  let truncated = false;
  for (const raw of stdout.split("\n")) {
    if (!raw) continue;
    if (hits.length >= maxMatches) {
      truncated = true;
      break;
    }
    // path:line:preview — path may contain colons on Windows drives; use first
    // two colon splits from the right-ish: match /^(.+?):(\d+):(.*)$/
    const match = /^(.+?):(\d+):(.*)$/u.exec(raw);
    if (!match) continue;
    const path = match[1]!.replace(/\\/g, "/");
    const line = Number(match[2]);
    if (!Number.isFinite(line) || line < 1) continue;
    hits.push({
      path,
      line,
      preview: (match[3] ?? "").slice(0, 240),
    });
  }
  return { hits, truncated };
}

function tryRipgrep(input: {
  workspaceRoot: string;
  pattern: string;
  literal: boolean;
  caseInsensitive: boolean;
  maxMatches: number;
  scopePath?: string;
  restrictedToAcl: boolean;
  allowedReadPaths: readonly string[];
  includeIgnored: boolean;
  matcher: WorkspaceIgnoreMatcher;
}): { hits: GrepHit[]; truncated: boolean } | null {
  const rg = resolveRgBinary();
  if (!rg) return null;

  // X3-A: always pass an explicit search path. Under agent/CI runtimes stdin is
  // often a readable socket; ripgrep's heuristic then searches stdin instead of
  // `./` and returns false-negative "(no matches)" for symbols that exist on disk.
  const args = [
    "--line-number",
    "--no-heading",
    "--color",
    "never",
    "--max-columns",
    "240",
    "--max-columns-preview",
    // Cap rg's own match stream slightly above our bound so we can mark truncated.
    "--max-count",
    String(Math.max(1, input.maxMatches)),
    "--no-messages",
  ];
  // X13-A: when the model opts into ignored paths, disable rg's ignore rules.
  // Otherwise leave rg's default gitignore behavior and still post-filter with
  // our matcher (covers default secret patterns that may be absent from .gitignore).
  if (input.includeIgnored) {
    args.push("--no-ignore", "--hidden");
  }
  if (input.caseInsensitive) args.push("-i");
  if (input.literal) args.push("-F");
  // Use -e so patterns starting with `-` cannot be parsed as flags, then an
  // explicit path after `--` so stdin is never searched.
  args.push("-e", input.pattern, "--", ".");

  const cwd = input.scopePath
    ? resolve(input.workspaceRoot, input.scopePath)
    : input.workspaceRoot;
  if (!existsSync(cwd)) return null;

  try {
    const result = spawnSync(rg, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      timeout: 15_000,
      // Close stdin so rg cannot treat the agent pipe/socket as search input.
      stdio: ["ignore", "pipe", "pipe"],
    });
    // rg exits 0 = matches, 1 = no matches, 2 = error
    if (result.status !== 0 && result.status !== 1) return null;
    const parsed = parseRgOutput(result.stdout ?? "", input.maxMatches);
    const hits = parsed.hits
      .map((hit) => {
        const cleaned = hit.path.replace(/^\.\//, "");
        const relative = input.scopePath
          ? `${input.scopePath.replace(/\/$/, "")}/${cleaned}`.replace(
              /\/+/g,
              "/",
            )
          : cleaned;
        return { ...hit, path: relative.replace(/^\.\//, "") };
      })
      .filter((hit) => {
        if (isLivePathIgnored(input.matcher, hit.path, { isDirectory: false })) {
          return false;
        }
        if (!input.restrictedToAcl) return true;
        return pathWithinAllowed(hit.path, input.allowedReadPaths);
      });
    return {
      hits: hits.slice(0, input.maxMatches),
      truncated: parsed.truncated || hits.length > input.maxMatches,
    };
  } catch {
    return null;
  }
}

function fallbackWalkSearch(input: {
  workspaceRoot: string;
  pattern: string;
  literal: boolean;
  caseInsensitive: boolean;
  maxMatches: number;
  scopePath?: string;
  restrictedToAcl: boolean;
  allowedReadPaths: readonly string[];
  matcher: WorkspaceIgnoreMatcher;
}): { hits: GrepHit[]; truncated: boolean; error?: string } {
  let regex: RegExp;
  try {
    const flags = input.caseInsensitive ? "iu" : "u";
    regex = input.literal
      ? new RegExp(escapeRegExp(input.pattern), flags)
      : new RegExp(input.pattern, flags);
  } catch (error) {
    return {
      hits: [],
      truncated: false,
      error: `Invalid regex: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const files = walkWorkspaceFiles({
    workspaceRoot: input.workspaceRoot,
    ...(input.scopePath ? { relativeDir: input.scopePath } : {}),
    maxEntries: 10_000,
  }).filter((file) => {
    if (isLivePathIgnored(input.matcher, file, { isDirectory: false })) {
      return false;
    }
    if (!input.restrictedToAcl) return true;
    return pathWithinAllowed(file, input.allowedReadPaths);
  });

  const hits: GrepHit[] = [];
  let truncated = false;
  for (const file of files) {
    if (hits.length >= input.maxMatches) {
      truncated = true;
      break;
    }
    try {
      const absolute = resolveWorkspaceFile(input.workspaceRoot, file);
      const bytes = readFileSync(absolute);
      if (bytes.byteLength > MAX_FILE_BYTES) continue;
      const text = bytes.toString("utf8");
      if (text.includes("\0")) continue;
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        if (hits.length >= input.maxMatches) {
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
  return { hits, truncated };
}

async function executeGrepSearch(
  args: Record<string, unknown>,
  ctx: Parameters<AgentToolDefinition["execute"]>[1],
): Promise<Awaited<ReturnType<AgentToolDefinition["execute"]>>> {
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

  const grepDecision = evaluateCodingToolCall(
    {
      tool: "grep_workspace",
      ...(scopePath
        ? { path: scopePath }
        : { paths: [...ctx.policy.allowedReadPaths] }),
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

  const maxMatches =
    typeof args.maxMatches === "number" && args.maxMatches > 0
      ? Math.min(args.maxMatches, 500)
      : DEFAULT_MAX_MATCHES;
  const literal = args.literal === true;
  const caseInsensitive = args.caseInsensitive === true;
  const includeIgnored = parseIncludeIgnoredFlag(args);
  const matcher = resolveLiveIgnoreMatcher(ctx.workspaceRoot, {
    includeIgnored,
  });

  const searchInput = {
    workspaceRoot: ctx.workspaceRoot,
    pattern,
    literal,
    caseInsensitive,
    maxMatches,
    ...(scopePath ? { scopePath } : {}),
    restrictedToAcl,
    allowedReadPaths: ctx.policy.allowedReadPaths,
    includeIgnored,
    matcher,
  };

  const rgResult = tryRipgrep(searchInput);
  const usedRipgrep = rgResult !== null;
  const result = rgResult ?? fallbackWalkSearch(searchInput);

  if ("error" in result && typeof result.error === "string") {
    return { ok: false, isError: true, content: result.error };
  }

  return {
    ok: true,
    content:
      result.hits.length > 0
        ? result.hits
            .map((hit) => `${hit.path}:${hit.line}:${hit.preview}`)
            .join("\n")
        : "(no matches)",
    data: {
      count: result.hits.length,
      truncated: result.truncated,
      restrictedToAcl,
      engine: usedRipgrep ? "ripgrep" : "walk",
      includeIgnored,
    },
  };
}

const INCLUDE_IGNORED_PROP = {
  type: "boolean",
  description:
    "Opt-out: include gitignored / .projectosignore / default-secret paths",
} as const;

export const grepSearchTool: AgentToolDefinition = {
  name: "grep_search",
  description:
    "Search workspace contents (ripgrep-first; regex or literal; bounded " +
    "line-numbered matches). Honors .gitignore, .projectosignore, and default " +
    "secret exclusions; pass include_ignored=true to opt out.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Regex source or literal" },
      path: {
        type: "string",
        description: "Optional file/dir scope",
      },
      literal: {
        type: "boolean",
        description: "Treat pattern as literal",
      },
      caseInsensitive: {
        type: "boolean",
        description: "Case-insensitive",
      },
      maxMatches: {
        type: "integer",
        minimum: 1,
        maximum: 500,
        description: `Match cap (default ${DEFAULT_MAX_MATCHES})`,
      },
      include_ignored: INCLUDE_IGNORED_PROP,
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  execute: executeGrepSearch,
};

/** Golden-profile alias of grep_search. */
export const grepTool: AgentToolDefinition = {
  ...grepSearchTool,
  name: "grep",
  description:
    "Fast content search (ripgrep-first; bounded line-numbered matches). " +
    "Honors ignore/secret exclusions; pass include_ignored=true to opt out.",
};
