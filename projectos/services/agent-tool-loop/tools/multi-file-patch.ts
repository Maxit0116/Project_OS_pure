import {
  gateLiveLockfileMutations,
  parseAllowLockfileMutation,
} from "../file-safety.js";
import {
  applyMultiFileTransaction,
  type MultiFileEditSpec,
} from "../multi-file-transaction.js";
import type { PatchHunk } from "../patch-editor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

function parseHunk(record: Record<string, unknown>): PatchHunk | null {
  const oldText =
    typeof record.oldText === "string"
      ? record.oldText
      : typeof record.old_string === "string"
        ? record.old_string
        : null;
  const newText =
    typeof record.newText === "string"
      ? record.newText
      : typeof record.new_string === "string"
        ? record.new_string
        : null;
  if (oldText === null || newText === null) return null;
  const replaceAll =
    record.replaceAll === true || record.replace_all === true;
  return {
    oldText,
    newText,
    ...(replaceAll ? { replaceAll: true } : {}),
  };
}

function parseEdits(
  value: unknown,
): { ok: true; edits: MultiFileEditSpec[] } | { ok: false; error: string } {
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false, error: "edits must be a non-empty array" };
  }
  const edits: MultiFileEditSpec[] = [];
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: `edits[${index}] must be an object` };
    }
    const record = item as Record<string, unknown>;
    if (typeof record.path !== "string") {
      return { ok: false, error: `edits[${index}].path must be a string` };
    }

    const edit: MultiFileEditSpec = { path: record.path };

    if (record.delete === true) {
      edit.delete = true;
      edits.push(edit);
      continue;
    }

    if (record.hunks !== undefined) {
      if (!Array.isArray(record.hunks) || record.hunks.length === 0) {
        return {
          ok: false,
          error: `edits[${index}].hunks must be a non-empty array when provided`,
        };
      }
      const hunks: PatchHunk[] = [];
      for (const [hunkIndex, hunkItem] of record.hunks.entries()) {
        if (!hunkItem || typeof hunkItem !== "object" || Array.isArray(hunkItem)) {
          return {
            ok: false,
            error: `edits[${index}].hunks[${hunkIndex}] must be an object`,
          };
        }
        const parsed = parseHunk(hunkItem as Record<string, unknown>);
        if (!parsed) {
          return {
            ok: false,
            error:
              `edits[${index}].hunks[${hunkIndex}] requires old_string/new_string ` +
              "(or oldText/newText)",
          };
        }
        hunks.push(parsed);
      }
      edit.hunks = hunks;
    }

    if (typeof record.contents === "string") {
      edit.contents = record.contents;
    }
    if (record.create === true) {
      edit.create = true;
    }

    edits.push(edit);
  }
  return { ok: true, edits };
}

/**
 * Atomic multi-file transactional patch tool.
 *
 * Validates every edit in memory first; on any mismatch returns a structured
 * diagnostic and leaves the workspace untouched. Successful batches commit as
 * one recoverable write transaction.
 */
export const applyMultiFilePatchTool: AgentToolDefinition = {
  name: "apply_multi_file_patch",
  description:
    "Atomic multi-file edits (hunks/create/write/delete). Exact→fuzzy " +
    "validate-all; any failure → full rollback. Prefer for coordinated changes.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      edits: {
        type: "array",
        description: "Ordered edits: hunks[], contents(+create), or delete=true",
        items: {
          type: "object",
          properties: {
            path: { type: "string", description: "Workspace-relative path" },
            hunks: {
              type: "array",
              description: "Search/replace hunks",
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
            contents: {
              type: "string",
              description: "Full contents (create/overwrite)",
            },
            create: {
              type: "boolean",
              description: "Fail if path exists",
            },
            delete: {
              type: "boolean",
              description: "Delete existing file",
            },
          },
          required: ["path"],
          additionalProperties: false,
        },
      },
      check_syntax: {
        type: "boolean",
        description: "Reject parse errors in TS/JS/JSON",
      },
      allowLockfileMutation: {
        type: "boolean",
        description:
          "Opt-in override to hand-edit lockfiles / generated artifacts",
      },
    },
    required: ["edits"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const parsed = parseEdits(args.edits);
    if (!parsed.ok) {
      return { ok: false, isError: true, content: parsed.error };
    }

    const paths: string[] = [];
    for (const edit of parsed.edits) {
      try {
        paths.push(assertWorkspaceRelative(edit.path));
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }
    }

    const lockGate = gateLiveLockfileMutations(paths, {
      allowLockfileMutation: parseAllowLockfileMutation(args),
    });
    if (!lockGate.ok) {
      return {
        ok: false,
        isError: true,
        content: lockGate.error,
        data: {
          lockfileGuarded: true,
          path: lockGate.path,
        } satisfies Record<string, unknown>,
      };
    }

    const decision = evaluateCodingToolCall(
      { tool: "apply_diff", paths },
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

    const result = await applyMultiFileTransaction({
      workspaceRoot: ctx.workspaceRoot,
      projectId: ctx.projectId,
      runId: ctx.runId,
      nodeId: ctx.nodeId,
      projectOSRoot: ctx.projectOSRoot,
      edits: parsed.edits.map((edit, index) => ({
        ...edit,
        path: paths[index]!,
      })),
      ...(args.check_syntax === true ? { checkSyntax: true } : {}),
    });

    if (!result.ok) {
      return {
        ok: false,
        isError: true,
        content: result.content,
        ...(result.data ? { data: result.data } : {}),
        ...(result.fileDiffs ? { fileDiffs: result.fileDiffs } : {}),
      };
    }

    return {
      ok: true,
      content: result.content,
      ...(result.data ? { data: result.data } : {}),
      ...(result.fileDiffs ? { fileDiffs: result.fileDiffs } : {}),
    };
  },
};
