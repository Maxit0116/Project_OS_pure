import {
  DEFAULT_MAX_READ_BYTES,
  readLiveWorkspaceTextFile,
} from "../file-safety.js";
import {
  assertWorkspaceRelative,
  resolveWorkspaceFile,
} from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

const DEFAULT_LIMIT = 400;
const MAX_LIMIT = 2_000;

function withLineNumbers(text: string, startLine: number): string {
  const lines = text.split("\n");
  const width = String(startLine + lines.length - 1).length;
  return lines
    .map((line, index) => `${String(startLine + index).padStart(width, " ")}|${line}`)
    .join("\n");
}

export const readFileTool: AgentToolDefinition = {
  name: "read_file",
  description:
    "Read a workspace file (1-based lines; optional offset/limit). " +
    "Refuses binary files and oversized blobs (>1MiB) to avoid garbled context. " +
    "Batch with other read-only tools (glob/grep) in one turn. " +
    "After a successful edit_file, skip full-file re-reads — use the returned diff.",
  readOnly: true,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Workspace-relative path" },
      offset: {
        type: "integer",
        description: "1-based start line",
        minimum: 1,
      },
      limit: {
        type: "integer",
        description: `Max lines (default ${DEFAULT_LIMIT})`,
        minimum: 1,
        maximum: MAX_LIMIT,
      },
      maxBytes: {
        type: "integer",
        description: `Max file size in bytes (default ${DEFAULT_MAX_READ_BYTES})`,
        minimum: 1,
      },
      allowBinary: {
        type: "boolean",
        description: "Opt-in to read files that look binary (not recommended)",
      },
    },
    required: ["path"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const rawPath = typeof args.path === "string" ? args.path : "";
    let relativePath: string;
    try {
      relativePath = assertWorkspaceRelative(rawPath);
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    const decision = evaluateCodingToolCall(
      { tool: "read_file", path: relativePath },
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

    try {
      const absolute = resolveWorkspaceFile(ctx.workspaceRoot, relativePath);
      const maxBytes =
        typeof args.maxBytes === "number" &&
        Number.isFinite(args.maxBytes) &&
        args.maxBytes > 0
          ? Math.floor(args.maxBytes)
          : DEFAULT_MAX_READ_BYTES;
      const inspected = readLiveWorkspaceTextFile(absolute, {
        maxBytes,
        ...(args.allowBinary === true ? { allowBinary: true } : {}),
      });
      if (!inspected.ok) {
        return {
          ok: false,
          isError: true,
          content: inspected.error,
          data: {
            path: relativePath,
            reason: inspected.reason,
            fidelityDenied: true,
          },
        };
      }

      const text = inspected.text;
      const lines = text.split("\n");
      const offset =
        typeof args.offset === "number" && Number.isInteger(args.offset) && args.offset > 0
          ? args.offset
          : 1;
      const limitRaw =
        typeof args.limit === "number" && Number.isInteger(args.limit) && args.limit > 0
          ? args.limit
          : DEFAULT_LIMIT;
      const limit = Math.min(limitRaw, MAX_LIMIT);
      const startIdx = offset - 1;
      const slice = lines.slice(startIdx, startIdx + limit);
      const truncated = startIdx + slice.length < lines.length;
      const numbered = withLineNumbers(slice.join("\n"), offset);
      return {
        ok: true,
        content: numbered,
        data: {
          path: relativePath,
          startLine: offset,
          endLine: offset + Math.max(slice.length - 1, 0),
          totalLines: lines.length,
          truncated,
          byteLength: inspected.byteLength,
          hadBom: inspected.hadBom,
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
