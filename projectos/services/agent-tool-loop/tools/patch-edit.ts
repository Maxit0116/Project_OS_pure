import {
  gateLiveLockfileMutation,
  parseAllowLockfileMutation,
} from "../file-safety.js";
import {
  applyWorkspacePatch,
  type PatchHunk,
} from "../patch-editor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

export interface SearchReplaceHunk {
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}

function toPatchHunk(hunk: SearchReplaceHunk): PatchHunk {
  return {
    oldText: hunk.old_string,
    newText: hunk.new_string,
    ...(hunk.replace_all === true ? { replaceAll: true } : {}),
  };
}

function parseSearchReplaceHunks(value: unknown): SearchReplaceHunk[] | null {
  if (!Array.isArray(value)) return null;
  const hunks: SearchReplaceHunk[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    if (
      typeof record.old_string !== "string" ||
      typeof record.new_string !== "string"
    ) {
      return null;
    }
    hunks.push({
      old_string: record.old_string,
      new_string: record.new_string,
      ...(record.replace_all === true ? { replace_all: true } : {}),
    });
  }
  return hunks;
}

/**
 * Resolve hunks from either a single top-level old_string/new_string pair
 * or an explicit multi-hunk `hunks` array.
 */
export function resolveEditFilePatchHunks(
  args: Record<string, unknown>,
):
  | { ok: true; hunks: SearchReplaceHunk[] }
  | { ok: false; error: string } {
  const hasSingle =
    typeof args.old_string === "string" || typeof args.new_string === "string";
  const hasHunks = args.hunks !== undefined;

  if (hasSingle && hasHunks) {
    return {
      ok: false,
      error:
        "Provide either top-level old_string/new_string or hunks[], not both",
    };
  }

  if (hasHunks) {
    const parsed = parseSearchReplaceHunks(args.hunks);
    if (parsed === null) {
      return {
        ok: false,
        error:
          "hunks must be an array of { old_string, new_string, replace_all? }",
      };
    }
    if (parsed.length === 0) {
      return { ok: false, error: "hunks must contain at least one entry" };
    }
    return { ok: true, hunks: parsed };
  }

  if (
    typeof args.old_string !== "string" ||
    typeof args.new_string !== "string"
  ) {
    return {
      ok: false,
      error:
        "edit_file_patch requires old_string + new_string, or a non-empty hunks[]",
    };
  }

  return {
    ok: true,
    hunks: [
      {
        old_string: args.old_string,
        new_string: args.new_string,
        ...(args.replace_all === true ? { replace_all: true } : {}),
      },
    ],
  };
}

/**
 * Precision Search/Replace patch tool.
 *
 * Prefer this over whole-file rewrites: uniqueness-checked str_replace hunks,
 * workspace path confinement, atomic recoverable write, and a unified diff
 * summary returned to the model (avoids 256KB truncation of full contents).
 */
export const editFilePatchTool: AgentToolDefinition = {
  name: "edit_file_patch",
  description:
    "Precision Search/Replace edit (exact→trimmed→indent unique match; " +
    "atomic; returns unified diff). Prefer over full-file rewrites.",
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
        description: "Multi-hunk edits (exclusive with top-level old/new_string)",
        items: {
          type: "object",
          properties: {
            old_string: { type: "string" },
            new_string: { type: "string" },
            replace_all: { type: "boolean" },
          },
          required: ["old_string", "new_string"],
          additionalProperties: false,
        },
      },
      allowLockfileMutation: {
        type: "boolean",
        description:
          "Opt-in override to hand-edit lockfiles / generated artifacts",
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

    const lockGate = gateLiveLockfileMutation(relativePath, {
      allowLockfileMutation: parseAllowLockfileMutation(args),
    });
    if (!lockGate.ok) {
      return {
        ok: false,
        isError: true,
        content: lockGate.error,
        data: { lockfileGuarded: true, path: relativePath },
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

    const resolved = resolveEditFilePatchHunks(args);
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
        ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
      };
    }

    const summary = {
      ok: true,
      path: relativePath,
      hunksApplied: patchHunks.length,
      changed: Boolean(result.fileDiff),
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
