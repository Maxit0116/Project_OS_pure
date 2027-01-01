import {
  gateLiveLockfileMutation,
  parseAllowLockfileMutation,
} from "../file-safety.js";
import { applyWorkspacePatch, type PatchHunk } from "../patch-editor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

function parseHunks(value: unknown): PatchHunk[] | null {
  if (!Array.isArray(value)) return null;
  const hunks: PatchHunk[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.oldText !== "string" || typeof record.newText !== "string") {
      return null;
    }
    hunks.push({
      oldText: record.oldText,
      newText: record.newText,
      ...(record.replaceAll === true ? { replaceAll: true } : {}),
    });
  }
  return hunks;
}

export const editPatchTool: AgentToolDefinition = {
  name: "edit_patch",
  description:
    "Apply str_replace / multi-hunk patch (uniqueness-checked; atomic). " +
    "Full contents only for new/small files.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Workspace-relative path" },
      hunks: {
        type: "array",
        description: "str_replace hunks (oldText → newText)",
        items: {
          type: "object",
          properties: {
            oldText: { type: "string" },
            newText: { type: "string" },
            replaceAll: { type: "boolean" },
          },
          required: ["oldText", "newText"],
          additionalProperties: false,
        },
      },
      contents: {
        type: "string",
        description: "Full contents (new/small files)",
      },
      allowFullWrite: {
        type: "boolean",
        description: "Allow full rewrite of larger files",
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
        data: {
          lockfileGuarded: true,
          path: relativePath,
        } satisfies Record<string, unknown>,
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
        data: {
          decision: decision.decision,
          reason: decision.reason,
        } satisfies Record<string, unknown>,
      };
    }

    const hunks = args.hunks !== undefined ? parseHunks(args.hunks) : [];
    if (args.hunks !== undefined && hunks === null) {
      return {
        ok: false,
        isError: true,
        content: "hunks must be an array of { oldText, newText, replaceAll? }",
      };
    }

    const result = await applyWorkspacePatch({
      workspaceRoot: ctx.workspaceRoot,
      projectId: ctx.projectId,
      runId: ctx.runId,
      nodeId: ctx.nodeId,
      projectOSRoot: ctx.projectOSRoot,
      path: relativePath,
      ...(hunks && hunks.length > 0 ? { hunks } : {}),
      ...(typeof args.contents === "string" ? { contents: args.contents } : {}),
      ...(args.allowFullWrite === true ? { allowFullWrite: true } : {}),
    });

    if (!result.ok) {
      return {
        ok: false,
        isError: true,
        content: result.content,
        ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
      };
    }

    return {
      ok: true,
      content: result.content,
      ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
    };
  },
};
