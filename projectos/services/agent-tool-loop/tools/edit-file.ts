/**
 * Golden `edit_file` primitive — unified exact + trimmed-indentation fuzzy
 * patch with structured nearby-line diff hints. Supports single or atomic
 * multi-hunk `edits[]` (V18). Absorbs the legacy `edit_file_patch` /
 * `edit_patch` / `hunks[]` surfaces for the default golden profile.
 *
 * V19: After successful `.ts`/`.tsx` edits, **prepends** a compact
 * `[TS Diagnostics]` block at line 1 when the lazy Language Service reports
 * errors (omitted when clean). Output stays lean — short summary + truncated
 * hunk context, never a full-file echo.
 *
 * V28 Track A: the same line-1 block also includes cross-file broken caller
 * diagnostics plus any `[Import Cycle]` detected via a bounded DFS on the
 * runtime import graph (type-only edges ignored) — zero extra tool calls.
 *
 * V29 Track A: cross-file caller noise is capped to ≤2 concise lines
 * (1 per file, ≤120 chars) + a compact `(+N more…)` summary, and identical
 * consecutive cross-file signatures are debounced. Local errors + import
 * cycles always surface immediately.
 */

import {
  collectPostEditTsImpact,
  formatPostEditImpactBlocks,
} from "../../harness/ts-language-service.js";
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

/** Cap unified-diff chars shown to the model (keeps Path C tokens lean). */
const MAX_DIFF_PREVIEW_CHARS = 2_000;
const MAX_DIFF_PREVIEW_LINES = 40;

function compactDiffPreview(diff: string | undefined): string | undefined {
  if (!diff) return undefined;
  const lines = diff.split(/\r?\n/u);
  const clippedLines =
    lines.length > MAX_DIFF_PREVIEW_LINES
      ? [...lines.slice(0, MAX_DIFF_PREVIEW_LINES), "…[diff truncated]"]
      : lines;
  let text = clippedLines.join("\n");
  if (text.length > MAX_DIFF_PREVIEW_CHARS) {
    text = `${text.slice(0, MAX_DIFF_PREVIEW_CHARS)}\n…[diff truncated]`;
  }
  return text;
}

function formatEditSummary(input: {
  path: string;
  hunksApplied: number;
  changed: boolean;
  matchMode: string;
  diffPreview?: string;
}): string {
  const status = input.changed ? "ok" : "no-op";
  const head =
    `edit_file ${status}: ${input.path} ` +
    `(${input.hunksApplied} hunk${input.hunksApplied === 1 ? "" : "s"}, ` +
    `match=${input.matchMode})`;
  if (!input.diffPreview) return head;
  return `${head}\n${input.diffPreview}`;
}

function toPatchHunk(hunk: SearchReplaceHunk): PatchHunk {
  return {
    oldText: hunk.old_string,
    newText: hunk.new_string,
    ...(hunk.replace_all === true ? { replaceAll: true } : {}),
  };
}

function parseEditEntries(
  value: unknown,
  label: "edits" | "hunks",
):
  | { ok: true; hunks: SearchReplaceHunk[] }
  | { ok: false; error: string } {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      error: `${label} must be an array of { old_string, new_string, replace_all? }`,
    };
  }
  const hunks: SearchReplaceHunk[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return {
        ok: false,
        error:
          `${label} must be { old_string, new_string } or { oldText, newText }`,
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
        `${label} must be { old_string, new_string } or { oldText, newText }`,
    };
  }
  if (hunks.length === 0) {
    return { ok: false, error: `${label} must contain at least one entry` };
  }
  return { ok: true, hunks };
}

/**
 * Accept golden `old_string`/`new_string`, atomic multi-hunk `edits[]`, or
 * legacy `oldText`/`newText` / `hunks[]`, so callers stay sharp.
 *
 * All multi-hunk forms are validated atomically by applyWorkspacePatch —
 * nothing is written unless every hunk matches uniquely (or replace_all).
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
  const hasEdits = args.edits !== undefined;
  const hasHunks = args.hunks !== undefined;

  if (hasEdits && hasHunks) {
    return {
      ok: false,
      error: "Provide either edits[] or hunks[], not both",
    };
  }

  if ((hasSnakeSingle || hasCamelSingle) && (hasEdits || hasHunks)) {
    return {
      ok: false,
      error:
        "Provide either top-level old/new text or edits[]/hunks[], not both",
    };
  }

  if (hasEdits) {
    return parseEditEntries(args.edits, "edits");
  }

  if (hasSnakeSingle || (hasHunks && !hasCamelSingle)) {
    // Prefer snake_case (Claude-Code / edit_file_patch style) when present.
    const snake = resolveEditFilePatchHunks(args);
    if (snake.ok) return snake;
    // If snake-style hunks failed but camelCase hunks may work, fall through.
    if (!hasHunks || hasSnakeSingle) return snake;
  }

  if (hasHunks) {
    return parseEditEntries(args.hunks, "hunks");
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
      "or a non-empty edits[] / hunks[]",
  };
}

const EDIT_ENTRY_SCHEMA = {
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
} as const;

export const editFileTool: AgentToolDefinition = {
  name: "edit_file",
  description:
    "Precision Search/Replace edit (exact→trimmed→indent unique match; " +
    "atomic multi-hunk edits[]; returns compact diff + nearby-line hints on mismatch). " +
    "Prefer over full rewrites. Trust the returned diff — do not re-read the " +
    "whole file after a successful patch. TS errors (compact cross-file " +
    "broken callers, debounced across identical edits) and runtime " +
    "[Import Cycle]s surface at line 1.",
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
      edits: {
        type: "array",
        description:
          "Atomic multi-hunk edits (exclusive with top-level old/new_string and hunks[])",
        items: EDIT_ENTRY_SCHEMA,
      },
      hunks: {
        type: "array",
        description:
          "Legacy alias for edits[] (exclusive with top-level old/new_string)",
        items: EDIT_ENTRY_SCHEMA,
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
    const rawDiff =
      result.diffPreview ?? result.fileDiff?.diff ?? undefined;
    const diffPreview = compactDiffPreview(rawDiff);
    const changed = Boolean(result.fileDiff);
    const summary = {
      ok: true as const,
      path: relativePath,
      hunksApplied: patchHunks.length,
      changed,
      matchMode,
      ...(result.matchTiers ? { matchTiers: result.matchTiers } : {}),
      ...(diffPreview ? { diffPreview } : {}),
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
    // V19/V28/V29: compact diagnostics + import cycles at line 1 (before any diff).
    const formatted = formatPostEditImpactBlocks(impact, {
      debounceKey: ctx.workspaceRoot,
    });
    const summaryText = formatEditSummary({
      path: relativePath,
      hunksApplied: patchHunks.length,
      changed,
      matchMode,
      ...(diffPreview ? { diffPreview } : {}),
    });
    const content = formatted.block
      ? `${formatted.block}\n\n${summaryText}`
      : summaryText;

    return {
      ok: true,
      content,
      data: {
        ...summary,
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
