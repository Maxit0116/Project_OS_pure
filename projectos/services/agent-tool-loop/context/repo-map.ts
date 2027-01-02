/**
 * AG-10 compact Repo Map — token-budgeted workspace summary for first-turn
 * coding context injection (directory tree + key files + exported symbols).
 */

import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";

import {
  estimateTokensFromText,
} from "../compaction/token-budget.js";
import {
  SKIP_DIR_NAMES,
  normalizeWorkspaceRelative,
  resolveWorkspaceFile,
  walkWorkspaceFiles,
} from "../path-safety.js";

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
]);

const PRIORITY_DIR_PREFIXES = [
  "src/",
  "lib/",
  "app/",
  "packages/",
  "projectos/services/",
  "services/",
];

const EXPORT_NAME_RE =
  /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gu;
const EXPORT_LIST_RE =
  /\bexport\s*\{([^}]+)\}/gu;

export interface RepoMapOptions {
  workspaceRoot: string;
  /** Soft token budget for the rendered markdown (default 2_000). */
  maxTokens?: number;
  /** Prefer these workspace-relative prefixes when truncating. */
  focusPaths?: readonly string[];
  /** Cap files scanned before ranking (default 800). */
  maxFilesScanned?: number;
  /** Cap export names kept per file (default 8). */
  maxExportsPerFile?: number;
  /** Cap files listed with export detail (default 48). */
  maxDetailFiles?: number;
  /** Include exported symbol names (default true). */
  includeExports?: boolean;
}

export interface RepoMapFileEntry {
  path: string;
  exports: string[];
  bytes: number;
  score: number;
}

export interface RepoMapResult {
  markdown: string;
  estimatedTokens: number;
  truncated: boolean;
  fileCount: number;
  directoryCount: number;
  files: RepoMapFileEntry[];
}

export const DEFAULT_REPO_MAP_MAX_TOKENS = 2_000;

function extractExportNames(source: string, limit: number): string[] {
  const names = new Set<string>();
  let match: RegExpExecArray | null;
  const decl = new RegExp(EXPORT_NAME_RE.source, EXPORT_NAME_RE.flags);
  while ((match = decl.exec(source)) !== null) {
    if (match[1]) names.add(match[1]);
    if (names.size >= limit) return [...names];
  }
  const listed = new RegExp(EXPORT_LIST_RE.source, EXPORT_LIST_RE.flags);
  while ((match = listed.exec(source)) !== null) {
    const body = match[1] ?? "";
    for (const part of body.split(",")) {
      const cleaned = part
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "")
        .trim();
      if (!cleaned) continue;
      const asMatch = cleaned.match(
        /^(?:type\s+)?([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+as\s+[A-Za-z_$][A-Za-z0-9_$]*)?$/,
      );
      if (asMatch?.[1]) names.add(asMatch[1]);
      if (names.size >= limit) return [...names];
    }
  }
  if (/\bexport\s+default\b/u.test(source) && !names.has("default")) {
    names.add("default");
  }
  return [...names];
}

function scorePath(
  path: string,
  focusPaths: readonly string[],
): number {
  let score = 0;
  const normalized = normalizeWorkspaceRelative(path);
  const base = normalized.split("/").pop() ?? normalized;
  if (CODE_EXTENSIONS.has(extname(normalized).toLowerCase())) score += 40;
  if (/\.(test|spec)\./u.test(base)) score -= 15;
  if (/^index\./u.test(base) || /^mod\./u.test(base)) score += 12;
  if (base === "package.json" || base === "README.md" || base === "tsconfig.json") {
    score += 25;
  }
  for (const prefix of PRIORITY_DIR_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      score += 20;
      break;
    }
  }
  for (const focus of focusPaths) {
    const f = normalizeWorkspaceRelative(focus);
    if (!f) continue;
    if (normalized === f || normalized.startsWith(`${f}/`) || f.startsWith(`${normalized}/`)) {
      score += 50;
    }
  }
  // Prefer shallow files slightly.
  const depth = normalized.split("/").length;
  score += Math.max(0, 8 - depth);
  return score;
}

function collectDirectories(files: readonly string[]): string[] {
  const dirs = new Set<string>();
  for (const file of files) {
    const parts = file.split("/");
    let acc = "";
    for (let i = 0; i < parts.length - 1; i += 1) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i]!;
      dirs.add(acc);
    }
  }
  return [...dirs].sort();
}

function renderDirectoryTree(
  directories: readonly string[],
  maxLines: number,
): { lines: string[]; truncated: boolean } {
  const roots = new Map<string, Set<string>>();
  for (const dir of directories) {
    const parts = dir.split("/");
    const top = parts[0]!;
    if (!roots.has(top)) roots.set(top, new Set());
    if (parts.length > 1) {
      roots.get(top)!.add(parts.slice(1, Math.min(parts.length, 3)).join("/"));
    }
  }
  const lines: string[] = [];
  const tops = [...roots.keys()].sort();
  for (const top of tops) {
    if (lines.length >= maxLines) {
      return { lines, truncated: true };
    }
    lines.push(`- ${top}/`);
    const children = [...(roots.get(top) ?? [])].sort().slice(0, 12);
    for (const child of children) {
      if (lines.length >= maxLines) {
        return { lines, truncated: true };
      }
      lines.push(`  - ${top}/${child}/`);
    }
  }
  return { lines, truncated: false };
}

function renderMarkdown(input: {
  files: readonly RepoMapFileEntry[];
  directories: readonly string[];
  includeExports: boolean;
  truncated: boolean;
  scannedFiles: number;
}): string {
  const tree = renderDirectoryTree(input.directories, 40);
  const lines: string[] = [
    "## Repo Map",
    `scanned_files: ${input.scannedFiles}`,
    `listed_files: ${input.files.length}`,
    `directories: ${input.directories.length}`,
    input.truncated || tree.truncated ? "truncated: true" : "truncated: false",
    "",
    "### Directory structure",
    ...(tree.lines.length > 0 ? tree.lines : ["- (empty)"]),
    "",
    "### Key files",
  ];
  for (const file of input.files) {
    if (input.includeExports && file.exports.length > 0) {
      lines.push(`- ${file.path} — exports: ${file.exports.join(", ")}`);
    } else {
      lines.push(`- ${file.path}`);
    }
  }
  return lines.join("\n");
}

/**
 * Build a compact, token-budgeted Repo Map for coding-agent context injection.
 */
export function buildRepoMap(options: RepoMapOptions): RepoMapResult {
  const maxTokens = options.maxTokens ?? DEFAULT_REPO_MAP_MAX_TOKENS;
  const maxFilesScanned = options.maxFilesScanned ?? 800;
  const maxExportsPerFile = options.maxExportsPerFile ?? 8;
  const maxDetailFiles = options.maxDetailFiles ?? 48;
  const includeExports = options.includeExports !== false;
  const focusPaths = options.focusPaths ?? [];

  const scanned = walkWorkspaceFiles({
    workspaceRoot: options.workspaceRoot,
    maxEntries: maxFilesScanned,
  }).filter((path) => {
    const base = path.split("/").pop() ?? path;
    return !SKIP_DIR_NAMES.has(base);
  });

  const ranked = scanned
    .map((path) => {
      let bytes = 0;
      try {
        bytes = statSync(resolveWorkspaceFile(options.workspaceRoot, path)).size;
      } catch {
        bytes = 0;
      }
      return {
        path,
        exports: [] as string[],
        bytes,
        score: scorePath(path, focusPaths),
      };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  const detailCandidates = ranked.slice(0, maxDetailFiles);
  if (includeExports) {
    for (const entry of detailCandidates) {
      if (!CODE_EXTENSIONS.has(extname(entry.path).toLowerCase())) continue;
      try {
        const source = readFileSync(
          resolveWorkspaceFile(options.workspaceRoot, entry.path),
          "utf8",
        );
        // Bound read cost for huge generated files.
        entry.exports = extractExportNames(source.slice(0, 120_000), maxExportsPerFile);
        if (entry.exports.length > 0) entry.score += Math.min(20, entry.exports.length * 2);
      } catch {
        // ignore unreadable
      }
    }
  }

  detailCandidates.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const directories = collectDirectories(scanned);

  let selected = detailCandidates.slice(0, maxDetailFiles);
  let truncated = scanned.length >= maxFilesScanned || ranked.length > selected.length;
  let markdown = renderMarkdown({
    files: selected,
    directories,
    includeExports,
    truncated,
    scannedFiles: scanned.length,
  });
  let tokens = estimateTokensFromText(markdown);

  while (tokens > maxTokens && selected.length > 4) {
    selected = selected.slice(0, Math.max(4, Math.floor(selected.length * 0.75)));
    truncated = true;
    markdown = renderMarkdown({
      files: selected,
      directories,
      includeExports,
      truncated,
      scannedFiles: scanned.length,
    });
    tokens = estimateTokensFromText(markdown);
  }

  // If still over budget, drop export detail then shrink tree via fewer files.
  if (tokens > maxTokens && includeExports) {
    markdown = renderMarkdown({
      files: selected,
      directories,
      includeExports: false,
      truncated: true,
      scannedFiles: scanned.length,
    });
    tokens = estimateTokensFromText(markdown);
    truncated = true;
  }

  while (tokens > maxTokens && selected.length > 2) {
    selected = selected.slice(0, selected.length - 1);
    truncated = true;
    markdown = renderMarkdown({
      files: selected,
      directories,
      includeExports: false,
      truncated,
      scannedFiles: scanned.length,
    });
    tokens = estimateTokensFromText(markdown);
  }

  // Final hard clip as last resort (keeps header usable).
  if (tokens > maxTokens) {
    const maxChars = Math.max(200, maxTokens * 4);
    markdown = `${markdown.slice(0, maxChars - 1)}…`;
    tokens = estimateTokensFromText(markdown);
    truncated = true;
  }

  return {
    markdown,
    estimatedTokens: tokens,
    truncated,
    fileCount: scanned.length,
    directoryCount: directories.length,
    files: selected,
  };
}

/** Prompt block ready to append into the system / first-turn context. */
export function repoMapToPromptBlock(result: RepoMapResult): string {
  return result.markdown;
}
