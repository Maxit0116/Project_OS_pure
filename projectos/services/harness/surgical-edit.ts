/**
 * X1-B — Surgical 3-tier fuzzy/anchor edit, pre-write syntax check, and
 * atomic multi-file patch with clean all-or-nothing rollback.
 *
 * Standalone harness module (clean exported API; not wired into the loop yet).
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import ts from "typescript";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SurgicalEditTier = "exact" | "fuzzy" | "anchor";

export interface SurgicalEditAnchor {
  /** Prefer matches near a declaration / reference of this symbol. */
  symbolName?: string;
  /** 1-based line to center the search window on. */
  aroundLine?: number;
  /** Half-window size in lines (default 40). */
  windowLines?: number;
}

export interface SurgicalEditSpec {
  /** Exact or approximate snippet to locate. */
  oldText: string;
  /** Replacement text (indent adapted to the matched file block). */
  newText: string;
  /** Tier-3 scoped match when the snippet appears more than once. */
  anchor?: SurgicalEditAnchor;
}

export interface SurgicalEditMatch {
  start: number;
  end: number;
  matchedText: string;
  startLine: number;
  endLine: number;
  tier: SurgicalEditTier;
}

export interface SurgicalEditResult {
  ok: boolean;
  content?: string;
  tier?: SurgicalEditTier;
  startLine?: number;
  endLine?: number;
  matchLines?: number[];
  error?: string;
}

export interface SyntaxErrorDetail {
  line: number;
  col: number;
  message: string;
}

export interface SyntaxValidationResult {
  valid: boolean;
  errors: SyntaxErrorDetail[];
}

export type AtomicFileOperation =
  | {
      op: "edit";
      path: string;
      oldText: string;
      newText: string;
      anchor?: SurgicalEditAnchor;
    }
  | { op: "create"; path: string; content: string }
  | { op: "write"; path: string; content: string }
  | { op: "delete"; path: string };

export interface AtomicMultiFilePatchResult {
  ok: boolean;
  appliedFiles: string[];
  rolledBack: boolean;
  errors: string[];
}

// ---------------------------------------------------------------------------
// Newline / indent helpers
// ---------------------------------------------------------------------------

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/gu, "\n").replace(/\r/gu, "\n");
}

function stripTrailingWs(line: string): string {
  return line.replace(/[ \t]+$/u, "");
}

function leadingWs(line: string): string {
  const match = /^[ \t]*/u.exec(line);
  return match?.[0] ?? "";
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function lineOfOffset(text: string, offset: number): number {
  return text.slice(0, Math.max(0, offset)).split("\n").length;
}

function splitNeedleLines(needle: string): {
  lines: string[];
  endsWithNewline: boolean;
} {
  const norm = normalizeNewlines(needle);
  const endsWithNewline = norm.endsWith("\n");
  const lines = norm.split("\n");
  if (endsWithNewline && lines[lines.length - 1] === "") lines.pop();
  return { lines, endsWithNewline };
}

function spanFromLineRange(
  text: string,
  lineStarts: readonly number[],
  startLine0: number,
  lineCount: number,
  needleEndsWithNewline: boolean,
  tier: SurgicalEditTier,
): SurgicalEditMatch {
  const start = lineStarts[startLine0] ?? text.length;
  const endLine0 = startLine0 + lineCount - 1;
  const nextLineStart =
    endLine0 + 1 < lineStarts.length ? lineStarts[endLine0 + 1]! : text.length;
  const matchedEnd =
    needleEndsWithNewline && nextLineStart > start && text[nextLineStart - 1] === "\n"
      ? nextLineStart
      : needleEndsWithNewline
        ? nextLineStart
        : nextLineStart > start && text[nextLineStart - 1] === "\n"
          ? nextLineStart - 1
          : nextLineStart;
  return {
    start,
    end: matchedEnd,
    matchedText: text.slice(start, matchedEnd),
    startLine: startLine0 + 1,
    endLine: endLine0 + 1,
    tier,
  };
}

/** Re-indent replacement so relative indent lands on the matched file block. */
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
      return `${matchedIndent}${line.trimStart()}`;
    })
    .join("\n");
}

// ---------------------------------------------------------------------------
// Tier locators
// ---------------------------------------------------------------------------

export function findExactMatches(
  haystack: string,
  needle: string,
): SurgicalEditMatch[] {
  if (!needle) return [];
  const text = normalizeNewlines(haystack);
  const needleNorm = normalizeNewlines(needle);
  const spans: SurgicalEditMatch[] = [];
  let from = 0;
  while (from <= text.length) {
    const idx = text.indexOf(needleNorm, from);
    if (idx < 0) break;
    const end = idx + needleNorm.length;
    spans.push({
      start: idx,
      end,
      matchedText: text.slice(idx, end),
      startLine: lineOfOffset(text, idx),
      endLine: lineOfOffset(text, Math.max(end - 1, idx)),
      tier: "exact",
    });
    from = idx + Math.max(needleNorm.length, 1);
  }
  return spans;
}

type NormalizeMode = "trailing_ws" | "indent";

function normalizeLine(line: string, mode: NormalizeMode): string {
  if (mode === "trailing_ws") return stripTrailingWs(line);
  return line.trim();
}

/** Whitespace / indentation-tolerant line-window matches. */
export function findFuzzyMatches(
  haystack: string,
  needle: string,
): SurgicalEditMatch[] {
  if (!needle) return [];
  const text = normalizeNewlines(haystack);
  const { lines: needleLines, endsWithNewline } = splitNeedleLines(needle);
  if (needleLines.length === 0) return [];

  const fileLines = text.split("\n");
  const lineStarts = buildLineStarts(text);
  const matches: SurgicalEditMatch[] = [];

  for (const mode of ["trailing_ws", "indent"] as const) {
    const needleNormalized = needleLines.map((line) => normalizeLine(line, mode));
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
          endsWithNewline,
          "fuzzy",
        ),
      );
    }
    if (matches.length > 0) return matches;
  }
  return matches;
}

function findSymbolCenterLine(text: string, symbolName: string): number | null {
  const name = symbolName.trim();
  if (!name) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const patterns = [
    new RegExp(
      `\\b(?:export\\s+)?(?:async\\s+)?(?:function|class|const|let|var|type|interface|enum)\\s+${escaped}\\b`,
      "u",
    ),
    new RegExp(`\\b${escaped}\\s*[=:(]`, "u"),
    new RegExp(`\\b${escaped}\\b`, "u"),
  ];
  const lines = normalizeNewlines(text).split("\n");
  for (const pattern of patterns) {
    for (let i = 0; i < lines.length; i += 1) {
      if (pattern.test(lines[i]!)) return i + 1;
    }
  }
  return null;
}

function filterMatchesByAnchor(
  text: string,
  matches: readonly SurgicalEditMatch[],
  anchor: SurgicalEditAnchor,
): SurgicalEditMatch[] {
  const windowLines = Math.max(1, anchor.windowLines ?? 40);
  let center: number | null = null;
  if (typeof anchor.aroundLine === "number" && Number.isFinite(anchor.aroundLine)) {
    center = Math.max(1, Math.floor(anchor.aroundLine));
  } else if (anchor.symbolName) {
    center = findSymbolCenterLine(text, anchor.symbolName);
  }
  if (center === null) return [...matches];

  const lo = center - windowLines;
  const hi = center + windowLines;
  const scoped = matches.filter(
    (match) => match.startLine <= hi && match.endLine >= lo,
  );
  if (scoped.length === 0) return [];

  // Prefer the closest unique match to the center line.
  const ranked = [...scoped].sort((a, b) => {
    const da = Math.abs(a.startLine - center!);
    const db = Math.abs(b.startLine - center!);
    return da - db || a.startLine - b.startLine;
  });
  const bestDistance = Math.abs(ranked[0]!.startLine - center);
  const best = ranked.filter(
    (match) => Math.abs(match.startLine - center!) === bestDistance,
  );
  return best.map((match) => ({ ...match, tier: "anchor" as const }));
}

function formatAmbiguousError(
  matches: readonly SurgicalEditMatch[],
  tier: SurgicalEditTier,
): string {
  const lines = matches.map((match) => match.startLine);
  return (
    `ambiguous match (${tier}): oldText matched ${matches.length} times at lines ` +
    `${lines.join(", ")}; provide a unique snippet or an anchor ` +
    `({ symbolName?, aroundLine?, windowLines? })`
  );
}

/**
 * Apply a surgical edit in memory.
 * Tier 1 exact → Tier 2 whitespace/indent fuzzy → Tier 3 optional anchor scope.
 */
export function applySurgicalEdit(
  content: string,
  edit: SurgicalEditSpec,
): SurgicalEditResult {
  if (!edit || typeof edit.oldText !== "string" || typeof edit.newText !== "string") {
    return { ok: false, error: "edit requires oldText and newText strings" };
  }
  if (edit.oldText.length === 0) {
    return { ok: false, error: "oldText must be non-empty" };
  }

  const text = normalizeNewlines(content);
  const exact = findExactMatches(text, edit.oldText);
  let matches: SurgicalEditMatch[] = exact;
  let tier: SurgicalEditTier = "exact";

  if (matches.length === 0) {
    matches = findFuzzyMatches(text, edit.oldText);
    tier = "fuzzy";
  }

  if (matches.length === 0) {
    return {
      ok: false,
      error: "oldText not found (exact and fuzzy tiers)",
      matchLines: [],
    };
  }

  if (matches.length > 1) {
    if (edit.anchor) {
      const anchored = filterMatchesByAnchor(text, matches, edit.anchor);
      if (anchored.length === 1) {
        matches = anchored;
        tier = "anchor";
      } else if (anchored.length === 0) {
        return {
          ok: false,
          error:
            "anchor scoped search found no match near the requested symbol/line",
          matchLines: matches.map((match) => match.startLine),
        };
      } else {
        return {
          ok: false,
          error: formatAmbiguousError(anchored, "anchor"),
          matchLines: anchored.map((match) => match.startLine),
        };
      }
    } else {
      return {
        ok: false,
        error: formatAmbiguousError(matches, tier),
        matchLines: matches.map((match) => match.startLine),
      };
    }
  } else if (edit.anchor) {
    // Unique match already; still mark as anchor when an anchor was supplied
    // and the match falls inside the window (helps telemetry).
    const anchored = filterMatchesByAnchor(text, matches, edit.anchor);
    if (anchored.length === 1) {
      matches = anchored;
      tier = "anchor";
    } else if (anchored.length === 0) {
      return {
        ok: false,
        error:
          "unique match exists but lies outside the provided anchor window",
        matchLines: matches.map((match) => match.startLine),
      };
    }
  }

  const match = matches[0]!;
  const replacement = adaptReplacementIndentation(
    match.matchedText,
    edit.oldText,
    edit.newText,
  );
  const next =
    text.slice(0, match.start) + replacement + text.slice(match.end);
  return {
    ok: true,
    content: next,
    tier,
    startLine: match.startLine,
    endLine: match.endLine,
    matchLines: [match.startLine],
  };
}

// ---------------------------------------------------------------------------
// Pre-write syntax validation
// ---------------------------------------------------------------------------

const SYNTAX_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
]);

function scriptKindForPath(filePath: string): ts.ScriptKind {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".tsx") return ts.ScriptKind.TSX;
  if (ext === ".jsx") return ts.ScriptKind.JSX;
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return ts.ScriptKind.JS;
  if (ext === ".json") return ts.ScriptKind.JSON;
  return ts.ScriptKind.TS;
}

function isSyntaxCheckable(filePath: string): boolean {
  return SYNTAX_EXTENSIONS.has(extname(filePath).toLowerCase());
}

/**
 * Catch syntax errors before writing dirty files to disk.
 * Uses TypeScript `createSourceFile` / `parseDiagnostics` for TS/JS and
 * `JSON.parse` for `.json`. Non-checkable extensions are treated as valid.
 */
export function validateSyntaxBeforeWrite(
  filePath: string,
  content: string,
): SyntaxValidationResult {
  if (!isSyntaxCheckable(filePath)) {
    return { valid: true, errors: [] };
  }

  const ext = extname(filePath).toLowerCase();
  if (ext === ".json") {
    try {
      JSON.parse(content);
      return { valid: true, errors: [] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const position = /position\s+(\d+)/iu.exec(message);
      let line = 1;
      let col = 1;
      if (position) {
        const offset = Number(position[1]);
        const before = content.slice(0, offset);
        const lines = before.split(/\r?\n/u);
        line = lines.length;
        col = (lines[lines.length - 1] ?? "").length + 1;
      }
      return {
        valid: false,
        errors: [{ line, col, message: `JSON parse error: ${message}` }],
      };
    }
  }

  try {
    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      scriptKindForPath(filePath),
    );
    const parseDiagnostics = (
      sourceFile as ts.SourceFile & {
        parseDiagnostics?: readonly ts.Diagnostic[];
      }
    ).parseDiagnostics;
    if (!parseDiagnostics || parseDiagnostics.length === 0) {
      return { valid: true, errors: [] };
    }
    const errors: SyntaxErrorDetail[] = parseDiagnostics.map((diagnostic) => {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
      if (typeof diagnostic.start === "number") {
        const pos = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
        return {
          line: pos.line + 1,
          col: pos.character + 1,
          message,
        };
      }
      return { line: 1, col: 1, message };
    });
    return { valid: false, errors };
  } catch (error) {
    return {
      valid: false,
      errors: [
        {
          line: 1,
          col: 1,
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}

// ---------------------------------------------------------------------------
// Atomic multi-file patch
// ---------------------------------------------------------------------------

function assertSafeRelativePath(workspaceRoot: string, filePath: string): string {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("path must be a non-empty string");
  }
  if (isAbsolute(filePath)) {
    throw new Error(`path must be workspace-relative: ${filePath}`);
  }
  const root = resolve(workspaceRoot);
  const absolute = resolve(root, filePath);
  const rel = relative(root, absolute);
  if (!rel || rel.startsWith("..") || rel.includes(`..${sep}`)) {
    throw new Error(`path escapes workspace: ${filePath}`);
  }
  if (rel.split(/[/\\]/u).includes(".git")) {
    throw new Error(`refusing to mutate .git path: ${filePath}`);
  }
  return normalize(rel).split(sep).join("/");
}

interface PreparedOp {
  relativePath: string;
  absolutePath: string;
  kind: "edit" | "create" | "write" | "delete";
  before: string | null;
  after: string | null;
  existed: boolean;
}

/**
 * Validate every file operation + syntax check in memory first, take backups,
 * write atomically, and roll back all files cleanly if any operation fails.
 */
export function applyAtomicMultiFilePatch(
  workspaceRoot: string,
  operations: readonly AtomicFileOperation[],
): AtomicMultiFilePatchResult {
  const errors: string[] = [];
  if (!Array.isArray(operations) || operations.length === 0) {
    return {
      ok: false,
      appliedFiles: [],
      rolledBack: false,
      errors: ["operations must be a non-empty array"],
    };
  }

  const root = resolve(workspaceRoot);
  if (!existsSync(root)) {
    return {
      ok: false,
      appliedFiles: [],
      rolledBack: false,
      errors: [`workspaceRoot does not exist: ${workspaceRoot}`],
    };
  }

  const seen = new Set<string>();
  const prepared: PreparedOp[] = [];
  /** In-memory overlay so later ops see earlier results. */
  const overlay = new Map<string, string | null>();

  for (const [index, operation] of operations.entries()) {
    let relativePath: string;
    try {
      relativePath = assertSafeRelativePath(root, operation.path);
    } catch (error) {
      errors.push(
        `op[${index}]: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { ok: false, appliedFiles: [], rolledBack: false, errors };
    }

    if (seen.has(relativePath)) {
      errors.push(`op[${index}]: duplicate path '${relativePath}'`);
      return { ok: false, appliedFiles: [], rolledBack: false, errors };
    }
    seen.add(relativePath);

    const absolutePath = join(root, relativePath);
    const existedOnDisk =
      existsSync(absolutePath) && statSync(absolutePath).isFile();
    let before: string | null;
    if (overlay.has(relativePath)) {
      before = overlay.get(relativePath) ?? null;
    } else if (existedOnDisk) {
      before = readFileSync(absolutePath, "utf8");
    } else if (existsSync(absolutePath)) {
      errors.push(
        `op[${index}]: path '${relativePath}' exists but is not a regular file`,
      );
      return { ok: false, appliedFiles: [], rolledBack: false, errors };
    } else {
      before = null;
    }

    let after: string | null;
    let kind: PreparedOp["kind"];

    if (operation.op === "delete") {
      if (before === null) {
        errors.push(`op[${index}]: cannot delete missing file '${relativePath}'`);
        return { ok: false, appliedFiles: [], rolledBack: false, errors };
      }
      after = null;
      kind = "delete";
    } else if (operation.op === "create") {
      if (before !== null) {
        errors.push(
          `op[${index}]: cannot create existing file '${relativePath}'`,
        );
        return { ok: false, appliedFiles: [], rolledBack: false, errors };
      }
      after = normalizeNewlines(operation.content);
      kind = "create";
    } else if (operation.op === "write") {
      after = normalizeNewlines(operation.content);
      kind = "write";
    } else if (operation.op === "edit") {
      if (before === null) {
        errors.push(`op[${index}]: cannot edit missing file '${relativePath}'`);
        return { ok: false, appliedFiles: [], rolledBack: false, errors };
      }
      const edited = applySurgicalEdit(before, {
        oldText: operation.oldText,
        newText: operation.newText,
        anchor: operation.anchor,
      });
      if (!edited.ok || edited.content === undefined) {
        errors.push(
          `op[${index}] ${relativePath}: ${edited.error ?? "edit failed"}`,
        );
        return { ok: false, appliedFiles: [], rolledBack: false, errors };
      }
      after = edited.content;
      kind = "edit";
    } else {
      errors.push(`op[${index}]: unknown operation`);
      return { ok: false, appliedFiles: [], rolledBack: false, errors };
    }

    if (after !== null) {
      const syntax = validateSyntaxBeforeWrite(relativePath, after);
      if (!syntax.valid) {
        const first = syntax.errors[0];
        const detail = first
          ? `${first.message} (line ${first.line}, col ${first.col})`
          : "syntax error";
        errors.push(`op[${index}] ${relativePath}: syntax check failed: ${detail}`);
        return { ok: false, appliedFiles: [], rolledBack: false, errors };
      }
    }

    overlay.set(relativePath, after);
    prepared.push({
      relativePath,
      absolutePath,
      kind,
      before,
      after,
      existed: existedOnDisk,
    });
  }

  // Commit with per-file temp write + rename; track applied for rollback.
  const applied: PreparedOp[] = [];
  try {
    for (const item of prepared) {
      if (item.after === null) {
        // delete
        if (existsSync(item.absolutePath)) {
          rmSync(item.absolutePath, { force: true });
        }
      } else {
        const dir = dirname(item.absolutePath);
        mkdirSync(dir, { recursive: true });
        const tempPath = `${item.absolutePath}.__pos_atomic_${process.pid}_${Date.now()}`;
        writeFileSync(tempPath, item.after, "utf8");
        renameSync(tempPath, item.absolutePath);
      }
      applied.push(item);
    }
    return {
      ok: true,
      appliedFiles: applied.map((item) => item.relativePath),
      rolledBack: false,
      errors: [],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`write failed: ${message}`);
    // Roll back everything already applied (reverse order).
    for (const item of [...applied].reverse()) {
      try {
        if (item.before === null) {
          if (existsSync(item.absolutePath)) {
            rmSync(item.absolutePath, { force: true });
          }
        } else {
          const dir = dirname(item.absolutePath);
          mkdirSync(dir, { recursive: true });
          writeFileSync(item.absolutePath, item.before, "utf8");
        }
      } catch (rollbackError) {
        errors.push(
          `rollback failed for ${item.relativePath}: ${
            rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError)
          }`,
        );
      }
    }
    return {
      ok: false,
      appliedFiles: [],
      rolledBack: true,
      errors,
    };
  }
}
