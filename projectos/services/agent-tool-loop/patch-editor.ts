import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { createTwoFilesPatch } from "diff";

import {
  RecoverableWriteTransactionKernel,
  bindCreateAuthorization,
  bindExistingFileAuthorization,
} from "../recoverable-write-transaction.js";
import {
  assertWorkspaceRelative,
  resolveWorkspaceDestination,
  resolveWorkspaceFile,
} from "./path-safety.js";
import type { AgentFileDiffRecord } from "./types.js";

/** Prefer targeted str_replace; full rewrite only for new or tiny files. */
export const SMALL_FILE_FULL_WRITE_BYTES = 8_192;

export interface PatchHunk {
  oldText: string;
  newText: string;
  replaceAll?: boolean;
}

export interface ApplyPatchInput {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  nodeId: string;
  projectOSRoot: string;
  path: string;
  /** Targeted replacements (preferred). */
  hunks?: readonly PatchHunk[];
  /** Full-file write (new/small files only, or when explicitly requested). */
  contents?: string;
  allowFullWrite?: boolean;
  kernel?: RecoverableWriteTransactionKernel;
}

export interface ApplyPatchResult {
  ok: boolean;
  content: string;
  fileDiff?: AgentFileDiffRecord;
  isError?: boolean;
}

function sha256Hex(bytes: Uint8Array | string): string {
  const data = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes;
  return `sha256:${createHash("sha256").update(data).digest("hex")}`;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let from = 0;
  while (from <= haystack.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    count += 1;
    from = idx + needle.length;
  }
  return count;
}

/** 1-based line numbers where `needle` occurs in `haystack`. */
export function findOccurrenceLines(haystack: string, needle: string): number[] {
  if (!needle) return [];
  const lines: number[] = [];
  let from = 0;
  while (from <= haystack.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    lines.push(haystack.slice(0, idx).split("\n").length);
    from = idx + Math.max(needle.length, 1);
  }
  return lines;
}

function formatSnippet(
  text: string,
  centerLine: number,
  radius = 2,
): string {
  const lines = text.split("\n");
  const start = Math.max(1, centerLine - radius);
  const end = Math.min(lines.length, centerLine + radius);
  const width = String(end).length;
  const out: string[] = [];
  for (let line = start; line <= end; line += 1) {
    out.push(`${String(line).padStart(width, " ")}|${lines[line - 1] ?? ""}`);
  }
  return out.join("\n");
}

/** Best-effort line-context hint when oldText is missing or ambiguous. */
export function buildMatchContextHint(
  text: string,
  oldText: string,
  occurrenceLines: readonly number[],
): string {
  if (occurrenceLines.length > 0) {
    const samples = occurrenceLines.slice(0, 5).map((line) => {
      return `match at line ${line}:\n${formatSnippet(text, line)}`;
    });
    const extra =
      occurrenceLines.length > 5
        ? `\n… and ${occurrenceLines.length - 5} more match(es)`
        : "";
    return `${samples.join("\n")}${extra}`;
  }

  const firstLine = oldText.split("\n").find((line) => line.trim().length > 0);
  if (firstLine) {
    const partialLines = findOccurrenceLines(text, firstLine);
    if (partialLines.length > 0) {
      const line = partialLines[0]!;
      return (
        `oldText not found exactly; closest partial match of first line at line ${line}:\n` +
        formatSnippet(text, line)
      );
    }
  }

  const total = text.split("\n").length;
  const mid = Math.max(1, Math.floor(total / 2));
  return `oldText not found; file has ${total} line(s). Mid-file context:\n${formatSnippet(text, mid)}`;
}

export function applyHunksToText(
  original: string,
  hunks: readonly PatchHunk[],
): { ok: true; next: string } | { ok: false; error: string } {
  if (hunks.length === 0) {
    return { ok: false, error: "edit_patch requires at least one hunk or contents" };
  }
  let next = original;
  for (const [index, hunk] of hunks.entries()) {
    if (typeof hunk.oldText !== "string" || typeof hunk.newText !== "string") {
      return { ok: false, error: `hunk[${index}] must include oldText and newText strings` };
    }
    if (hunk.oldText === hunk.newText) {
      return { ok: false, error: `hunk[${index}] oldText and newText are identical` };
    }
    if (!hunk.oldText) {
      return { ok: false, error: `hunk[${index}] oldText must be non-empty for str_replace` };
    }
    const occurrenceLines = findOccurrenceLines(next, hunk.oldText);
    const occurrences = occurrenceLines.length;
    if (occurrences === 0) {
      return {
        ok: false,
        error:
          `hunk[${index}] oldText not found (uniqueness check failed).\n` +
          buildMatchContextHint(next, hunk.oldText, occurrenceLines),
      };
    }
    if (!hunk.replaceAll && occurrences !== 1) {
      return {
        ok: false,
        error:
          `hunk[${index}] oldText matched ${occurrences} times; ` +
          "refuse ambiguous replace (set replaceAll=true to replace every occurrence).\n" +
          buildMatchContextHint(next, hunk.oldText, occurrenceLines),
      };
    }
    if (hunk.replaceAll) {
      next = next.split(hunk.oldText).join(hunk.newText);
    } else {
      next = next.replace(hunk.oldText, hunk.newText);
    }
  }
  return { ok: true, next };
}

export async function applyWorkspacePatch(
  input: ApplyPatchInput,
): Promise<ApplyPatchResult> {
  let relativePath: string;
  try {
    relativePath = assertWorkspaceRelative(input.path);
  } catch (error) {
    return {
      ok: false,
      isError: true,
      content: error instanceof Error ? error.message : String(error),
    };
  }
  const kernel = input.kernel ?? new RecoverableWriteTransactionKernel();
  const exists = existsSync(resolveWorkspaceDestination(input.workspaceRoot, relativePath)) &&
    (() => {
      try {
        resolveWorkspaceFile(input.workspaceRoot, relativePath);
        return true;
      } catch {
        return false;
      }
    })();

  let beforeText = "";
  let beforeBytes: Uint8Array | undefined;
  if (exists) {
    beforeBytes = readFileSync(resolveWorkspaceFile(input.workspaceRoot, relativePath));
    beforeText = Buffer.from(beforeBytes).toString("utf8");
  }

  let afterText: string;
  if (input.hunks && input.hunks.length > 0) {
    if (!exists) {
      return {
        ok: false,
        isError: true,
        content: `Cannot apply hunks to missing file '${relativePath}' (create with contents instead)`,
      };
    }
    const applied = applyHunksToText(beforeText, input.hunks);
    if (!applied.ok) {
      return { ok: false, isError: true, content: applied.error };
    }
    afterText = applied.next;
  } else if (typeof input.contents === "string") {
    // New files may use full contents. Existing files only when small or explicitly allowed.
    const allowFull =
      input.allowFullWrite === true ||
      !exists ||
      (beforeBytes !== undefined &&
        beforeBytes.byteLength <= SMALL_FILE_FULL_WRITE_BYTES);
    if (!allowFull) {
      return {
        ok: false,
        isError: true,
        content:
          `Full-file write refused for '${relativePath}' ` +
          `(>${SMALL_FILE_FULL_WRITE_BYTES} bytes). Use targeted hunks (str_replace) instead.`,
      };
    }
    afterText = input.contents;
  } else {
    return {
      ok: false,
      isError: true,
      content: "edit_patch requires hunks[] and/or contents",
    };
  }

  if (exists && afterText === beforeText) {
    return {
      ok: true,
      content: JSON.stringify({
        ok: true,
        path: relativePath,
        changed: false,
        message: "No content change",
      }),
    };
  }

  const afterBytes = Buffer.from(afterText, "utf8");
  mkdirSync(input.projectOSRoot, { recursive: true });
  mkdirSync(dirname(resolveWorkspaceDestination(input.workspaceRoot, relativePath)), {
    recursive: true,
  });

  const authorization = exists
    ? bindExistingFileAuthorization({
        operation: "modify",
        projectId: input.projectId,
        nodeId: input.nodeId,
        workspaceRoot: input.workspaceRoot,
        relativePath,
      })
    : bindCreateAuthorization({
        projectId: input.projectId,
        nodeId: input.nodeId,
        workspaceRoot: input.workspaceRoot,
        relativePath,
      });

  const result = await kernel.execute({
    runId: input.runId,
    projectId: input.projectId,
    workspaceRoot: input.workspaceRoot,
    projectOSRoot: input.projectOSRoot,
    restoreAuthority: { kind: "project_api" },
    operations: [
      {
        authorization,
        ...(beforeBytes ? { beforeBytes } : {}),
        afterBytes,
      },
    ],
  });

  if (result.outcome !== "committed") {
    return {
      ok: false,
      isError: true,
      content: `Atomic write failed (${result.outcome}) for '${relativePath}'`,
      fileDiff: {
        path: relativePath,
        ...(beforeBytes ? { beforeSha256: sha256Hex(beforeBytes) } : {}),
        afterSha256: sha256Hex(afterBytes),
        diff: createTwoFilesPatch(
          relativePath,
          relativePath,
          beforeText,
          afterText,
          "",
          "",
          { context: 3 },
        ),
        backupId: result.backupId,
      },
    };
  }

  const diff = createTwoFilesPatch(
    relativePath,
    relativePath,
    beforeText,
    afterText,
    "",
    "",
    { context: 3 },
  );
  const fileDiff: AgentFileDiffRecord = {
    path: relativePath,
    ...(beforeBytes ? { beforeSha256: sha256Hex(beforeBytes) } : {}),
    afterSha256: sha256Hex(afterBytes),
    diff,
    backupId: result.backupId,
  };

  return {
    ok: true,
    content: JSON.stringify({
      ok: true,
      path: relativePath,
      changed: true,
      backupId: result.backupId,
      bytes: afterBytes.byteLength,
    }),
    fileDiff,
  };
}
