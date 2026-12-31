/**
 * Golden `edit_file` primitive — unified exact + trimmed-indentation fuzzy
 * patch with structured nearby-line diff hints. Supports single or multi-hunk
 * edits. Absorbs the legacy `edit_file_patch` / `edit_patch` surfaces for the
 * default golden profile.
 */

import {
  applyWorkspacePatch,
  type PatchHunk,
} from "../patch-editor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";
import {
  resolveEditFilePatchHunks,
  type SearchReplaceHunk,
} from "./patch-edit.js";

function toPatchHunk(hunk: SearchReplaceHunk): PatchHunk {
  return {
    oldText: hunk.old_string,
    newText: hunk.new_string,
    ...(hunk.replace_all === true ? { replaceAll: true } : {}),
  };
}

/**
 * Accept golden `old_string`/`new_string` OR legacy `oldText`/`newText` at the
 * top level / inside hunks[], so callers migrating from edit_patch stay sharp.
 */
export function resolveEditFileHunks(
  args: Record<string, unknown>,
):
  | { ok: true; hunks: SearchReplaceHunk[] }
  | { ok: false; error: string } {
  const hasSnakeSingle =
    typeof args.old_string === "string" || typeof args.new_string === "string";
  const hasCamelSingle =
    typeof args.oldText === "string" || typeof args.newText === "string";
  const hasHunks = args.hunks !== undefined;

  if ((hasSnakeSingle || hasCamelSingle) && hasHunks) {
    return {
      ok: false,
      error: "Provide either top-level old/new text or hunks[], not both",
    };
  }

  if (hasSnakeSingle || (hasHunks && !hasCamelSingle)) {
    // Prefer snake_case (Claude-Code / edit_file_patch style) when present.
    const snake = resolveEditFilePatchHunks(args);
    if (snake.ok) return snake;
    // If snake-style hunks failed but camelCase hunks may work, fall through.
    if (!hasHunks || hasSnakeSingle) return snake;
  }

  if (hasHunks && Array.isArray(args.hunks)) {
    const hunks: SearchReplaceHunk[] = [];
    for (const item of args.hunks) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return {
          ok: false,
          error:
            "hunks must be { old_string, new_string } or { oldText, newText }",
        };
      }
      const record = item as Record<string, unknown>;
      if (
        typeof record.old_string === "string" &&
        typeof record.new_string === "string"
      ) {
        hunks.push({
          old_string: record.old_string,
          new_string: record.new_string,
          ...(record.replace_all === true || record.replaceAll === true
            ? { replace_all: true }
            : {}),
        });
        continue;
      }
      if (
        typeof record.oldText === "string" &&
        typeof record.newText === "string"
      ) {
        hunks.push({
          old_string: record.oldText,
          new_string: record.newText,
          ...(record.replaceAll === true || record.replace_all === true
            ? { replace_all: true }
            : {}),
        });
        continue;
      }
      return {
        ok: false,
        error:
          "hunks must be { old_string, new_string } or { oldText, newText }",
      };
    }
    if (hunks.length === 0) {
      return { ok: false, error: "hunks must contain at least one entry" };
    }
    return { ok: true, hunks };
  }

  if (typeof args.oldText === "string" && typeof args.newText === "string") {
    return {
      ok: true,
      hunks: [
        {
          old_string: args.oldText,
          new_string: args.newText,
          ...(args.replaceAll === true || args.replace_all === true
            ? { replace_all: true }
            : {}),
        },
      ],
    };
  }

  return {
    ok: false,
    error:
      "edit_file requires old_string + new_string (or oldText + newText), " +
      "or a non-empty hunks[]",
  };
}

export const editFileTool: AgentToolDefinition = {
  name: "edit_file",
  description:
    "Precision Search/Replace edit (exact→trimmed→indent unique match; " +
    "atomic; returns unified diff + nearby-line hints on mismatch). " +
    "Supports single or multi-hunk edits. Prefer over full rewrites. " +
    "Trust the returned diff — do not re-read the whole file after a successful patch.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "Workspace-relative path",
      },
      old_string: {
        type: "string",
        description: "Exact text to find (must be unique unless replace_all)",
      },
      new_string: {
        type: "string",
        description: "Replacement text",
      },
      replace_all: {
        type: "boolean",
        description: "Replace every occurrence",
      },
      hunks: {
        type: "array",
        description:
          "Multi-hunk edits (exclusive with top-level old/new_string)",
        items: {
          type: "object",
          properties: {
            old_string: { type: "string" },
            new_string: { type: "string" },
            replace_all: { type: "boolean" },
            oldText: { type: "string" },
            newText: { type: "string" },
            replaceAll: { type: "boolean" },
          },
          additionalProperties: false,
        },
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
      { tool: "apply_diff", path: relativePath },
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

    const resolved = resolveEditFileHunks(args);
    if (!resolved.ok) {
      return { ok: false, isError: true, content: resolved.error };
    }

    const patchHunks = resolved.hunks.map(toPatchHunk);
    const result = await applyWorkspacePatch({
      workspaceRoot: ctx.workspaceRoot,
      projectId: ctx.projectId,
      runId: ctx.runId,
      nodeId: ctx.nodeId,
      projectOSRoot: ctx.projectOSRoot,
      path: relativePath,
      hunks: patchHunks,
    });

    if (!result.ok) {
      return {
        ok: false,
        isError: true,
        content: result.content,
        data: {
          ok: false,
          path: relativePath,
          ...(result.mismatch
            ? {
                mismatch: result.mismatch,
                closestWindows: result.mismatch.closestWindows,
              }
            : {}),
        },
        ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
      };
    }

    const matchMode = result.matchMode ?? "exact";
    const diffPreview =
      result.diffPreview ?? result.fileDiff?.diff ?? undefined;
    const summary = {
      ok: true as const,
      path: relativePath,
      hunksApplied: patchHunks.length,
      changed: Boolean(result.fileDiff),
      matchMode,
      ...(result.matchTiers ? { matchTiers: result.matchTiers } : {}),
      ...(diffPreview ? { diffPreview } : {}),
      ...(result.fileDiff
        ? {
            beforeSha256: result.fileDiff.beforeSha256,
            afterSha256: result.fileDiff.afterSha256,
            backupId: result.fileDiff.backupId,
            unifiedDiff: result.fileDiff.diff,
          }
        : { message: "No content change" }),
    };

    return {
      ok: true,
      content: JSON.stringify(summary, null, 2),
      data: summary,
      ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
    };
  },
};
