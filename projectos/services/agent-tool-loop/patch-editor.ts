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

/** How a search block was located inside the file. */
export type PatchMatchTier = "exact" | "line_trimmed" | "indent_normalized";

export interface PatchMatchSpan {
  /** 0-based UTF-16 offset into the (EOL-normalized) haystack. */
  start: number;
  end: number;
  /** Exact matched file text (preserves target indentation / trailing spaces). */
  matchedText: string;
  /** 1-based start line of the match. */
  startLine: number;
  /** 1-based end line of the match (inclusive). */
  endLine: number;
  tier: PatchMatchTier;
}

export interface ClosestPatchCandidate {
  startLine: number;
  endLine: number;
  score: number;
  lines: string[];
}

function sha256Hex(bytes: Uint8Array | string): string {
  const data = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes;
  return `sha256:${createHash("sha256").update(data).digest("hex")}`;
}

/** Normalize CRLF/CR → LF for deterministic matching. */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/gu, "\n").replace(/\r/gu, "\n");
}

function stripTrailingWsLine(line: string): string {
  return line.replace(/[ \t]+$/u, "");
}

function leadingWs(line: string): string {
  const match = /^[ \t]*/u.exec(line);
  return match?.[0] ?? "";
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

function formatExactLines(
  text: string,
  startLine: number,
  endLine: number,
): string {
  const lines = text.split("\n");
  const start = Math.max(1, startLine);
  const end = Math.min(lines.length, endLine);
  const width = String(end).length;
  const out: string[] = [];
  for (let line = start; line <= end; line += 1) {
    out.push(`${String(line).padStart(width, " ")}|${lines[line - 1] ?? ""}`);
  }
  return out.join("\n");
}

/**
 * Build line-offset index for a newline-normalized string.
 * `lineStarts[i]` is the 0-based char offset of line i (0-based).
 */
function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function spanFromLineRange(
  text: string,
  lineStarts: readonly number[],
  startLine0: number,
  lineCount: number,
  needleEndsWithNewline: boolean,
  tier: PatchMatchTier,
): PatchMatchSpan {
  const start = lineStarts[startLine0] ?? text.length;
  const endLine0 = startLine0 + lineCount - 1;
  const nextLineStart =
    endLine0 + 1 < lineStarts.length ? lineStarts[endLine0 + 1]! : text.length;
  // Include the newline after the last matched line only when the needle
  // itself ended with a newline (exact EOL semantics for replacement).
  const matchedEnd =
    needleEndsWithNewline && nextLineStart > start && text[nextLineStart - 1] === "\n"
      ? nextLineStart
      : needleEndsWithNewline
        ? nextLineStart
        : nextLineStart > start && text[nextLineStart - 1] === "\n"
          ? nextLineStart - 1
          : nextLineStart;
  const matchedText = text.slice(start, matchedEnd);
  return {
    start,
    end: matchedEnd,
    matchedText,
    startLine: startLine0 + 1,
    endLine: endLine0 + 1,
    tier,
  };
}

type LineNormalizeMode = "trailing_ws" | "indent";

function normalizeLine(line: string, mode: LineNormalizeMode): string {
  if (mode === "trailing_ws") return stripTrailingWsLine(line);
  return line.trim();
}

/**
 * Find all unique line-window matches under a normalization mode.
 * Empty needle lines still participate (blank-line anchors).
 */
export function findNormalizedLineMatches(
  haystack: string,
  needle: string,
  mode: LineNormalizeMode,
): PatchMatchSpan[] {
  if (!needle) return [];
  const text = normalizeNewlines(haystack);
  const needleNorm = normalizeNewlines(needle);
  // Preserve a trailing empty line only when the needle ends with \n.
  const needleEndsWithNl = needleNorm.endsWith("\n");
  const needleLines = needleNorm.split("\n");
  if (needleEndsWithNl && needleLines[needleLines.length - 1] === "") {
    needleLines.pop();
  }
  if (needleLines.length === 0) return [];

  const fileLines = text.split("\n");
  // File split keeps a trailing "" when text ends with \n — that's fine for
  // sliding windows; we only match needleLines.length consecutive entries.
  const needleNormalized = needleLines.map((line) => normalizeLine(line, mode));
  const lineStarts = buildLineStarts(text);
  const matches: PatchMatchSpan[] = [];
  const tier: PatchMatchTier =
    mode === "trailing_ws" ? "line_trimmed" : "indent_normalized";

  for (let i = 0; i + needleLines.length <= fileLines.length; i += 1) {
    let ok = true;
    for (let j = 0; j < needleLines.length; j += 1) {
      if (normalizeLine(fileLines[i + j]!, mode) !== needleNormalized[j]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    matches.push(
      spanFromLineRange(
        text,
        lineStarts,
        i,
        needleLines.length,
        needleEndsWithNl,
        tier,
      ),
    );
  }
  return matches;
}

/** Tier-1 exact substring matches (after EOL normalization). */
export function findExactMatches(
  haystack: string,
  needle: string,
): PatchMatchSpan[] {
  if (!needle) return [];
  const text = normalizeNewlines(haystack);
  const needleNorm = normalizeNewlines(needle);
  const spans: PatchMatchSpan[] = [];
  let from = 0;
  while (from <= text.length) {
    const idx = text.indexOf(needleNorm, from);
    if (idx < 0) break;
    const end = idx + needleNorm.length;
    const startLine = text.slice(0, idx).split("\n").length;
    const endLine = text.slice(0, Math.max(end - 1, idx)).split("\n").length;
    spans.push({
      start: idx,
      end,
      matchedText: text.slice(idx, end),
      startLine,
      endLine,
      tier: "exact",
    });
    from = idx + Math.max(needleNorm.length, 1);
  }
  return spans;
}

/**
 * Multi-tier locator: exact → trailing-ws/EOL-trimmed → indent-normalized.
 * Returns matches from the first tier that yields any hit (caller enforces uniqueness).
 */
export function locatePatchMatches(
  haystack: string,
  needle: string,
): { tier: PatchMatchTier; matches: PatchMatchSpan[] } {
  const exact = findExactMatches(haystack, needle);
  if (exact.length > 0) return { tier: "exact", matches: exact };

  const trimmed = findNormalizedLineMatches(haystack, needle, "trailing_ws");
  if (trimmed.length > 0) return { tier: "line_trimmed", matches: trimmed };

  const indented = findNormalizedLineMatches(haystack, needle, "indent");
  if (indented.length > 0) {
    return { tier: "indent_normalized", matches: indented };
  }

  return { tier: "exact", matches: [] };
}

/**
 * Re-indent `newText` so its relative indentation (vs the search needle)
 * lands on the matched file block's indentation. Preserves target style.
 */
export function adaptReplacementIndentation(
  matchedText: string,
  needle: string,
  newText: string,
): string {
  const matchedLines = normalizeNewlines(matchedText).split("\n");
  const needleLines = normalizeNewlines(needle).split("\n");
  const newLines = normalizeNewlines(newText).split("\n");

  const matchedFirst = matchedLines.find((line) => line.trim().length > 0);
  const needleFirst = needleLines.find((line) => line.trim().length > 0);
  if (!matchedFirst || !needleFirst) return normalizeNewlines(newText);

  const matchedIndent = leadingWs(matchedFirst);
  const needleIndent = leadingWs(needleFirst);
  if (matchedIndent === needleIndent) return normalizeNewlines(newText);

  return newLines
    .map((line) => {
      if (line.trim().length === 0) return line;
      if (needleIndent && line.startsWith(needleIndent)) {
        return `${matchedIndent}${line.slice(needleIndent.length)}`;
      }
      // Fallback: replace leading whitespace wholesale with matched indent.
      return `${matchedIndent}${line.trimStart()}`;
    })
    .join("\n");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const prev = new Array<number>(cols);
  const curr = new Array<number>(cols);
  for (let j = 0; j < cols; j += 1) prev[j] = j;
  for (let i = 1; i < rows; i += 1) {
    curr[0] = i;
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    for (let j = 0; j < cols; j += 1) prev[j] = curr[j]!;
  }
  return prev[b.length]!;
}

/**
 * Rank closest line-window candidates when no unique match exists (Tier 3).
 * Score is similarity in [0, 1] over indent-normalized line joins.
 */
export function findClosestPatchCandidates(
  haystack: string,
  needle: string,
  limit = 3,
): ClosestPatchCandidate[] {
  const text = normalizeNewlines(haystack);
  const needleNorm = normalizeNewlines(needle);
  let needleLines = needleNorm.split("\n");
  if (needleNorm.endsWith("\n") && needleLines[needleLines.length - 1] === "") {
    needleLines = needleLines.slice(0, -1);
  }
  if (needleLines.length === 0) return [];

  const fileLines = text.split("\n");
  const needleKey = needleLines.map((line) => line.trim()).join("\n");
  if (!needleKey.trim()) return [];

  const candidates: ClosestPatchCandidate[] = [];
  const window = needleLines.length;
  for (let i = 0; i + window <= fileLines.length; i += 1) {
    const slice = fileLines.slice(i, i + window);
    const key = slice.map((line) => line.trim()).join("\n");
    const maxLen = Math.max(needleKey.length, key.length, 1);
    const distance = levenshtein(needleKey, key);
    const score = 1 - distance / maxLen;
    if (score <= 0) continue;
    candidates.push({
      startLine: i + 1,
      endLine: i + window,
      score,
      lines: slice,
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.startLine - b.startLine);
  // Dedupe overlapping top hits by start line proximity.
  const picked: ClosestPatchCandidate[] = [];
  for (const candidate of candidates) {
    if (
      picked.some(
        (other) =>
          Math.abs(other.startLine - candidate.startLine) < window,
      )
    ) {
      continue;
    }
    picked.push(candidate);
    if (picked.length >= limit) break;
  }
  return picked;
}

function formatClosestCandidates(
  text: string,
  candidates: readonly ClosestPatchCandidate[],
): string {
  if (candidates.length === 0) return "";
  return candidates
    .map((candidate, index) => {
      const pct = Math.round(candidate.score * 100);
      const body = formatExactLines(
        text,
        candidate.startLine,
        candidate.endLine,
      );
      return (
        `closest candidate #${index + 1} ` +
        `(lines ${candidate.startLine}-${candidate.endLine}, ~${pct}% similar):\n` +
        body
      );
    })
    .join("\n");
}

/** Best-effort line-context hint when oldText is missing or ambiguous. */
export function buildMatchContextHint(
  text: string,
  oldText: string,
  occurrenceLines: readonly number[],
): string {
  const normalized = normalizeNewlines(text);
  if (occurrenceLines.length > 0) {
    const samples = occurrenceLines.slice(0, 5).map((line) => {
      return `match at line ${line}:\n${formatSnippet(normalized, line)}`;
    });
    const extra =
      occurrenceLines.length > 5
        ? `\n… and ${occurrenceLines.length - 5} more match(es)`
        : "";
    return `${samples.join("\n")}${extra}`;
  }

  const closest = findClosestPatchCandidates(normalized, oldText, 3);
  if (closest.length > 0) {
    return (
      `oldText not found exactly; showing closest candidate line range(s) ` +
      `with exact file lines:\n` +
      formatClosestCandidates(normalized, closest)
    );
  }

  const firstLine = oldText.split("\n").find((line) => line.trim().length > 0);
  if (firstLine) {
    const partialLines = findOccurrenceLines(normalized, firstLine);
    if (partialLines.length > 0) {
      const line = partialLines[0]!;
      return (
        `oldText not found exactly; closest partial match of first line at line ${line}:\n` +
        formatSnippet(normalized, line)
      );
    }
  }

  const total = normalized.split("\n").length;
  const mid = Math.max(1, Math.floor(total / 2));
  return `oldText not found; file has ${total} line(s). Mid-file context:\n${formatSnippet(normalized, mid)}`;
}

function buildMismatchError(input: {
  hunkIndex: number;
  haystack: string;
  needle: string;
  matches: readonly PatchMatchSpan[];
  reason: "not_found" | "ambiguous";
}): string {
  const { hunkIndex, haystack, needle, matches, reason } = input;
  const text = normalizeNewlines(haystack);
  if (reason === "ambiguous") {
    const lines = matches.map((match) => match.startLine);
    return (
      `edit_mismatch: hunk[${hunkIndex}] oldText matched ${matches.length} times ` +
      `(tier=${matches[0]?.tier ?? "exact"}); ` +
      "refuse ambiguous replace (set replaceAll=true to replace every occurrence).\n" +
      buildMatchContextHint(text, needle, lines)
    );
  }

  const closest = findClosestPatchCandidates(text, needle, 3);
  const closestBlock =
    closest.length > 0
      ? `\n${formatClosestCandidates(text, closest)}`
      : `\n${buildMatchContextHint(text, needle, [])}`;

  return (
    `edit_mismatch: hunk[${hunkIndex}] oldText not found ` +
    `(tried exact, line-trimmed, and indent-normalized matching).` +
    closestBlock
  );
}

function applySingleMatch(
  haystack: string,
  match: PatchMatchSpan,
  needle: string,
  newText: string,
): string {
  const text = normalizeNewlines(haystack);
  const replacement =
    match.tier === "indent_normalized"
      ? adaptReplacementIndentation(match.matchedText, needle, newText)
      : normalizeNewlines(newText);
  return text.slice(0, match.start) + replacement + text.slice(match.end);
}

function applyAllMatches(
  haystack: string,
  matches: readonly PatchMatchSpan[],
  needle: string,
  newText: string,
): string {
  // Apply from end → start so earlier offsets stay valid.
  const ordered = [...matches].sort((a, b) => b.start - a.start);
  let next = normalizeNewlines(haystack);
  for (const match of ordered) {
    const replacement =
      match.tier === "indent_normalized"
        ? adaptReplacementIndentation(match.matchedText, needle, newText)
        : normalizeNewlines(newText);
    next = next.slice(0, match.start) + replacement + next.slice(match.end);
  }
  return next;
}

function detectNewlineStyle(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function restoreNewlineStyle(text: string, style: "\r\n" | "\n"): string {
  const normalized = normalizeNewlines(text);
  return style === "\r\n" ? normalized.replace(/\n/gu, "\r\n") : normalized;
}

export function applyHunksToText(
  original: string,
  hunks: readonly PatchHunk[],
): { ok: true; next: string } | { ok: false; error: string } {
  if (hunks.length === 0) {
    return { ok: false, error: "edit_patch requires at least one hunk or contents" };
  }
  // Work in EOL-normalized space so CRLF drift never causes false mismatches,
  // then restore the file's original newline style on success.
  const newlineStyle = detectNewlineStyle(original);
  let next = normalizeNewlines(original);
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

    const located = locatePatchMatches(next, hunk.oldText);
    const matches = located.matches;
    if (matches.length === 0) {
      return {
        ok: false,
        error: buildMismatchError({
          hunkIndex: index,
          haystack: next,
          needle: hunk.oldText,
          matches,
          reason: "not_found",
        }),
      };
    }
    if (!hunk.replaceAll && matches.length !== 1) {
      return {
        ok: false,
        error: buildMismatchError({
          hunkIndex: index,
          haystack: next,
          needle: hunk.oldText,
          matches,
          reason: "ambiguous",
        }),
      };
    }

    if (hunk.replaceAll) {
      next = applyAllMatches(next, matches, hunk.oldText, hunk.newText);
    } else {
      next = applySingleMatch(next, matches[0]!, hunk.oldText, hunk.newText);
    }
  }
  return { ok: true, next: restoreNewlineStyle(next, newlineStyle) };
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
