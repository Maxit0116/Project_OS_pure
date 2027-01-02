/**
 * Golden `write_file` primitive — atomic create/overwrite with workspace
 * boundary enforcement. Prefer `edit_file` for targeted patches on existing
 * source; use this for new files or intentional full rewrites.
 *
 * V19: After successful `.ts`/`.tsx` writes, **prepends** a compact
 * `[TS Diagnostics]` block at line 1 when the lazy Language Service reports
 * errors (omitted when clean).
 *
 * V29 Track A: shares edit_file's compact/debounced cross-file impact path
 * so full rewrites do not re-introduce verbose caller chatter.
 */

import { join } from "node:path";

import {
  collectPostEditTsImpact,
  formatPostEditImpactBlocks,
} from "../../harness/ts-language-service.js";
import {
  gateLiveLockfileMutation,
  parseAllowLockfileMutation,
  preserveLiveWriteContents,
} from "../file-safety.js";
import { applyWorkspacePatch } from "../patch-editor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import {
  formatProtectedFileError,
  isProtectedPath,
} from "../protected-files.js";
import type { AgentToolDefinition } from "../types.js";

export const writeFileTool: AgentToolDefinition = {
  name: "write_file",
  description:
    "Atomically create or overwrite a workspace file (full contents). " +
    "Prefer edit_file for targeted patches on existing source. " +
    "Refuses lockfiles/generated artifacts unless allowLockfileMutation=true. " +
    "Preserves existing CRLF/LF + UTF-8 BOM on overwrite (mode via write kernel). " +
    "TS errors (compact cross-file callers + import cycles) surface as " +
    "[TS Diagnostics] at line 1.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Workspace-relative path" },
      contents: { type: "string", description: "Full file contents to write" },
      allowLockfileMutation: {
        type: "boolean",
        description:
          "Opt-in override to hand-edit lockfiles / generated artifacts",
      },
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

    // X4-A: refuse prompt-/config-protected paths before any disk write.
    if (
      ctx.protectedPaths &&
      ctx.protectedPaths.length > 0 &&
      isProtectedPath(relativePath, ctx.protectedPaths)
    ) {
      return {
        ok: false,
        isError: true,
        content: formatProtectedFileError(relativePath),
        data: { protected: true, path: relativePath },
      };
    }

    // X13-A: refuse lockfiles / generated artifacts unless explicitly allowed.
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

    // Preserve BOM/EOL on overwrite; executable mode stays with the kernel.
    const preserved = preserveLiveWriteContents(
      join(ctx.workspaceRoot, relativePath),
      args.contents,
    );

    const result = await applyWorkspacePatch({
      workspaceRoot: ctx.workspaceRoot,
      projectId: ctx.projectId,
      runId: ctx.runId,
      nodeId: ctx.nodeId,
      projectOSRoot: ctx.projectOSRoot,
      path: relativePath,
      contents: preserved.contents,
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

    const impact = collectPostEditTsImpact({
      workspaceRoot: ctx.workspaceRoot,
      filePath: relativePath,
    });
    const formatted = formatPostEditImpactBlocks(impact, {
      debounceKey: ctx.workspaceRoot,
    });
    const lean =
      `write_file ${changed ? "ok" : "no-op"}: ${relativePath} ` +
      `(${bytesWritten} bytes)`;
    // V19/V29: compact diagnostics at line 1 (before confirmation).
    const content = formatted.block
      ? `${formatted.block}\n\n${lean}`
      : lean;

    return {
      ok: true,
      content,
      data: {
        ...summary,
        path: relativePath,
        ...(formatted.surfacedDiagnostics.length > 0
          ? {
              tsDiagnostics: formatted.surfacedDiagnostics.map((d) => d.text),
            }
          : {}),
        ...(formatted.surfacedImportCycles.length > 0
          ? {
              importCycles: formatted.surfacedImportCycles.map((c) => c.text),
            }
          : {}),
        ...(formatted.crossFileDiagnosticsSurfaced > 0
          ? {
              crossFileDiagnosticsSurfaced:
                formatted.crossFileDiagnosticsSurfaced,
            }
          : {}),
        ...(formatted.importCycleDiagnosticsSurfaced > 0
          ? {
              importCycleDiagnosticsSurfaced:
                formatted.importCycleDiagnosticsSurfaced,
            }
          : {}),
        ...(formatted.crossFileDebounced
          ? { crossFileDiagnosticsDebounced: true }
          : {}),
      },
      ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
    };
  },
};
