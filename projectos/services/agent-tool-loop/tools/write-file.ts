/**
 * Golden `write_file` primitive — atomic create/overwrite with workspace
 * boundary enforcement. Prefer `edit_file` for targeted patches on existing
 * source; use this for new files or intentional full rewrites.
 *
 * V19: After successful `.ts`/`.tsx` writes, **prepends** a compact
 * `[TS Diagnostics]` block at line 1 when the lazy Language Service reports
 * errors (omitted when clean).
 */

import {
  collectInlineTsDiagnostics,
  prependTsDiagnosticsBlock,
} from "../../harness/ts-language-service.js";
import { applyWorkspacePatch } from "../patch-editor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import type { AgentToolDefinition } from "../types.js";

export const writeFileTool: AgentToolDefinition = {
  name: "write_file",
  description:
    "Atomically create or overwrite a workspace file (full contents). " +
    "Prefer edit_file for targeted patches on existing source. " +
    "TS errors surface as [TS Diagnostics] at line 1.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Workspace-relative path" },
      contents: { type: "string", description: "Full file contents to write" },
    },
    required: ["path", "contents"],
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

    if (typeof args.contents !== "string") {
      return {
        ok: false,
        isError: true,
        content: "write_file requires string contents",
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

    const result = await applyWorkspacePatch({
      workspaceRoot: ctx.workspaceRoot,
      projectId: ctx.projectId,
      runId: ctx.runId,
      nodeId: ctx.nodeId,
      projectOSRoot: ctx.projectOSRoot,
      path: relativePath,
      contents: args.contents,
      allowFullWrite: true,
    });

    if (!result.ok) {
      return {
        ok: false,
        isError: true,
        content: result.content,
        ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
      };
    }

    const bytesWritten = Buffer.byteLength(args.contents, "utf8");
    const changed = Boolean(result.fileDiff);
    const summary = {
      ok: true,
      path: relativePath,
      bytesWritten,
      changed,
      ...(result.fileDiff
        ? {
            beforeSha256: result.fileDiff.beforeSha256,
            afterSha256: result.fileDiff.afterSha256,
            backupId: result.fileDiff.backupId,
          }
        : { message: "No content change" }),
    };

    const diagEntries = collectInlineTsDiagnostics({
      workspaceRoot: ctx.workspaceRoot,
      filePath: relativePath,
    });
    const lean =
      `write_file ${changed ? "ok" : "no-op"}: ${relativePath} ` +
      `(${bytesWritten} bytes)`;
    // V19: diagnostics at line 1 (before confirmation).
    const content = prependTsDiagnosticsBlock(lean, diagEntries);

    return {
      ok: true,
      content,
      data: {
        ...summary,
        path: relativePath,
        ...(diagEntries.length > 0
          ? { tsDiagnostics: diagEntries.map((d) => d.text) }
          : {}),
      },
      ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
    };
  },
};
