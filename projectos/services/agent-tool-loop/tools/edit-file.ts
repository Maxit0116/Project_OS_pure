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
 *
 * X2-A: wires harness `surgical-edit` (exact → whitespace/indent fuzzy →
 * optional anchor) plus pre-write TS/JSON syntax validation so corrupt
 * patches never silently land on disk. Return shapes stay backward compatible.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createTwoFilesPatch } from "diff";

import {
  collectPostEditTsImpact,
  formatPostEditImpactBlocks,
} from "../../harness/ts-language-service.js";
import {
  applySurgicalEdit,
  validateSyntaxBeforeWrite,
  type SurgicalEditAnchor,
  type SurgicalEditTier,
} from "../../harness/surgical-edit.js";
import {
  gateLiveLockfileMutation,
  parseAllowLockfileMutation,
} from "../file-safety.js";
import {
  applyHunksToText,
  applyWorkspacePatch,
  type PatchHunk,
  type PatchMatchMode,
  type PatchMatchTier,
} from "../patch-editor.js";
import { assertWorkspaceRelative } from "../path-safety.js";
import { evaluateCodingToolCall, policyErrorContent } from "../policy.js";
import {
  formatProtectedFileError,
  isProtectedPath,
} from "../protected-files.js";
import type { AgentToolDefinition } from "../types.js";
import {
  mapSurgicalTierToPatch,
  matchModeFromSurgicalTiers,
  recordSurgicalTier,
} from "../x2-adoption.js";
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

function parseAnchor(value: unknown): SurgicalEditAnchor | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const anchor: SurgicalEditAnchor = {};
  if (typeof record.symbolName === "string" && record.symbolName.trim()) {
    anchor.symbolName = record.symbolName.trim();
  }
  if (typeof record.aroundLine === "number" && Number.isFinite(record.aroundLine)) {
    anchor.aroundLine = Math.max(1, Math.floor(record.aroundLine));
  }
  if (typeof record.windowLines === "number" && Number.isFinite(record.windowLines)) {
    anchor.windowLines = Math.max(1, Math.floor(record.windowLines));
  }
  if (
    anchor.symbolName === undefined &&
    anchor.aroundLine === undefined &&
    anchor.windowLines === undefined
  ) {
    return undefined;
  }
  return anchor;
}

function parseEditEntries(
  value: unknown,
  label: "edits" | "hunks",
):
  | { ok: true; hunks: SearchReplaceHunk[]; anchors: Array<SurgicalEditAnchor | undefined> }
  | { ok: false; error: string } {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      error: `${label} must be an array of { old_string, new_string, replace_all? }`,
    };
  }
  const hunks: SearchReplaceHunk[] = [];
  const anchors: Array<SurgicalEditAnchor | undefined> = [];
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
      anchors.push(parseAnchor(record.anchor));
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
      anchors.push(parseAnchor(record.anchor));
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
  return { ok: true, hunks, anchors };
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
  | {
      ok: true;
      hunks: SearchReplaceHunk[];
      anchors: Array<SurgicalEditAnchor | undefined>;
    }
  | { ok: false; error: string } {
  const hasSnakeSingle =
    typeof args.old_string === "string" || typeof args.new_string === "string";
  const hasCamelSingle =
    typeof args.oldText === "string" || typeof args.newText === "string";
  const hasEdits = args.edits !== undefined;
  const hasHunks = args.hunks !== undefined;
  const topAnchor = parseAnchor(args.anchor);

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
    if (snake.ok) {
      return {
        ok: true,
        hunks: snake.hunks,
        anchors: snake.hunks.map(() => topAnchor),
      };
    }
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
      anchors: [topAnchor],
    };
  }

  return {
    ok: false,
    error:
      "edit_file requires old_string + new_string (or oldText + newText), " +
      "or a non-empty edits[] / hunks[]",
  };
}

const ANCHOR_SCHEMA = {
  type: "object",
  properties: {
    symbolName: { type: "string" },
    aroundLine: { type: "integer", minimum: 1 },
    windowLines: { type: "integer", minimum: 1 },
  },
  additionalProperties: false,
} as const;

const EDIT_ENTRY_SCHEMA = {
  type: "object",
  properties: {
    old_string: { type: "string" },
    new_string: { type: "string" },
    replace_all: { type: "boolean" },
    oldText: { type: "string" },
    newText: { type: "string" },
    replaceAll: { type: "boolean" },
    anchor: ANCHOR_SCHEMA,
  },
  additionalProperties: false,
} as const;

function formatSyntaxRejection(
  relativePath: string,
  errors: readonly { line: number; col: number; message: string }[],
): string {
  const lines = errors
    .slice(0, 8)
    .map((error) => `  L${error.line}:${error.col}: ${error.message}`);
  const extra =
    errors.length > 8 ? `\n  (+${errors.length - 8} more…)` : "";
  return (
    `[Syntax Check] Refused to write ${relativePath} — would introduce ` +
    `syntax errors:\n${lines.join("\n")}${extra}\n` +
    `Fix the edit and retry; file left unchanged.`
  );
}

/**
 * Apply hunks via X1 surgical edit (exact → fuzzy → optional anchor). Falls
 * back to the legacy multi-tier patch locator when surgical matching fails
 * (preserves V18/V19 fuzzy behavior) or when any hunk requests replace_all.
 */
export function applyEditHunksWithSurgicalFallback(
  beforeText: string,
  hunks: readonly SearchReplaceHunk[],
  anchors: readonly (SurgicalEditAnchor | undefined)[],
):
  | {
      ok: true;
      next: string;
      matchMode: PatchMatchMode;
      matchTiers: PatchMatchTier[];
      surgicalTiers: SurgicalEditTier[];
      usedSurgical: boolean;
      diffPreview: string;
    }
  | { ok: false; error: string; mismatch?: unknown } {
  const patchHunks = hunks.map(toPatchHunk);
  const needsReplaceAll = hunks.some((hunk) => hunk.replace_all === true);

  if (!needsReplaceAll) {
    let next = beforeText;
    const surgicalTiers: SurgicalEditTier[] = [];
    let surgicalOk = true;
    let surgicalError = "";
    for (let i = 0; i < hunks.length; i += 1) {
      const hunk = hunks[i]!;
      const anchor = anchors[i];
      const applied = applySurgicalEdit(next, {
        oldText: hunk.old_string,
        newText: hunk.new_string,
        ...(anchor ? { anchor } : {}),
      });
      if (!applied.ok || applied.content === undefined || !applied.tier) {
        surgicalOk = false;
        surgicalError = applied.error ?? `hunk[${i}] surgical edit failed`;
        break;
      }
      next = applied.content;
      surgicalTiers.push(applied.tier);
    }
    if (surgicalOk) {
      const matchTiers = surgicalTiers.map(
        (tier) => mapSurgicalTierToPatch(tier).matchTier,
      );
      const matchMode = matchModeFromSurgicalTiers(surgicalTiers);
      const diffPreview = createTwoFilesPatch(
        "before",
        "after",
        beforeText,
        next,
        "",
        "",
        { context: 2 },
      );
      return {
        ok: true,
        next,
        matchMode,
        matchTiers,
        surgicalTiers,
        usedSurgical: true,
        diffPreview,
      };
    }
    // Fall through to legacy locator (unless an explicit anchor was required).
    if (anchors.some((anchor) => anchor !== undefined)) {
      return { ok: false, error: surgicalError };
    }
  }

  const legacy = applyHunksToText(beforeText, patchHunks);
  if (!legacy.ok) {
    return {
      ok: false,
      error: legacy.error,
      ...(legacy.mismatch ? { mismatch: legacy.mismatch } : {}),
    };
  }
  return {
    ok: true,
    next: legacy.next,
    matchMode: legacy.matchMode,
    matchTiers: [...legacy.matchTiers],
    surgicalTiers: [],
    usedSurgical: false,
    diffPreview: legacy.diffPreview,
  };
}

export const editFileTool: AgentToolDefinition = {
  name: "edit_file",
  description:
    "Precision Search/Replace edit (exact→trimmed→indent unique match; " +
    "atomic multi-hunk edits[]; returns compact diff + nearby-line hints on mismatch). " +
    "Prefer over full rewrites. Trust the returned diff — do not re-read the " +
    "whole file after a successful patch. Refuses lockfiles/generated artifacts " +
    "unless allowLockfileMutation=true. TS errors (compact cross-file " +
    "broken callers, debounced across identical edits) and runtime " +
    "[Import Cycle]s surface at line 1. Pre-write TS/JSON syntax check " +
    "rejects corrupt patches without writing.",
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
      anchor: ANCHOR_SCHEMA,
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

    const resolved = resolveEditFileHunks(args);
    if (!resolved.ok) {
      return { ok: false, isError: true, content: resolved.error };
    }

    const absolutePath = join(ctx.workspaceRoot, relativePath);
    if (!existsSync(absolutePath)) {
      return {
        ok: false,
        isError: true,
        content: `Cannot apply hunks to missing file '${relativePath}' (create with contents instead)`,
      };
    }

    let beforeText: string;
    try {
      beforeText = readFileSync(absolutePath, "utf8");
    } catch (error) {
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }

    const applied = applyEditHunksWithSurgicalFallback(
      beforeText,
      resolved.hunks,
      resolved.anchors,
    );
    if (!applied.ok) {
      return {
        ok: false,
        isError: true,
        content: applied.error,
        data: {
          ok: false,
          path: relativePath,
          ...(applied.mismatch
            ? {
                mismatch: applied.mismatch,
                closestWindows:
                  typeof applied.mismatch === "object" &&
                  applied.mismatch &&
                  "closestWindows" in (applied.mismatch as object)
                    ? (applied.mismatch as { closestWindows?: unknown })
                        .closestWindows
                    : undefined,
              }
            : {}),
        },
      };
    }

    recordSurgicalTier(ctx.x2Adoption, applied.surgicalTiers);

    // X2-A: never write a syntax-broken TS/JS/JSON file.
    const syntax = validateSyntaxBeforeWrite(relativePath, applied.next);
    if (!syntax.valid) {
      if (ctx.x2Adoption) {
        ctx.x2Adoption.syntaxCheckRejections += 1;
      }
      return {
        ok: false,
        isError: true,
        content: formatSyntaxRejection(relativePath, syntax.errors),
        data: {
          ok: false,
          path: relativePath,
          syntaxCheckRejected: true,
          syntaxErrors: syntax.errors,
        },
      };
    }

    const result = await applyWorkspacePatch({
      workspaceRoot: ctx.workspaceRoot,
      projectId: ctx.projectId,
      runId: ctx.runId,
      nodeId: ctx.nodeId,
      projectOSRoot: ctx.projectOSRoot,
      path: relativePath,
      contents: applied.next,
      allowFullWrite: true,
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

    const matchMode = applied.matchMode;
    const rawDiff =
      applied.diffPreview ?? result.diffPreview ?? result.fileDiff?.diff ?? undefined;
    const diffPreview = compactDiffPreview(rawDiff);
    const changed = Boolean(result.fileDiff);
    const summary = {
      ok: true as const,
      path: relativePath,
      hunksApplied: resolved.hunks.length,
      changed,
      matchMode,
      matchTiers: applied.matchTiers,
      ...(applied.usedSurgical
        ? { surgicalTiers: applied.surgicalTiers }
        : {}),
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
      hunksApplied: resolved.hunks.length,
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
