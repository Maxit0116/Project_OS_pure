/**
 * X2-D — Semantic grouped diff + CI failure auto-fix brief builder.
 *
 * Parses unified `git diff` into architectural-layer groups with touched
 * symbols and risk flags, and turns raw CI / test / compiler logs into a
 * compact, deterministic fix prompt for automated self-repair.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SemanticDiffLayer =
  | "core-logic"
  | "types-contracts"
  | "tests"
  | "config-build"
  | "docs"
  | "other";

export type SemanticRiskFlag =
  | "public-api-break"
  | "deleted-test"
  | "large-hunk"
  | "deleted-file"
  | "new-dependency"
  | "ci-config-change"
  | "schema-change";

export interface SemanticDiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  header: string;
  lines: string[];
}

export interface SemanticDiffFile {
  path: string;
  oldPath?: string;
  status: "added" | "deleted" | "modified" | "renamed";
  layer: SemanticDiffLayer;
  symbols: string[];
  riskFlags: SemanticRiskFlag[];
  additions: number;
  deletions: number;
  hunks: SemanticDiffHunk[];
}

export interface SemanticDiffGroup {
  layer: SemanticDiffLayer;
  files: SemanticDiffFile[];
  symbols: string[];
  riskFlags: SemanticRiskFlag[];
  additions: number;
  deletions: number;
}

export interface SemanticGroupedDiff {
  files: SemanticDiffFile[];
  groups: SemanticDiffGroup[];
  allSymbols: string[];
  allRiskFlags: SemanticRiskFlag[];
  totalAdditions: number;
  totalDeletions: number;
}

export type CiFailureSource =
  | "github-actions"
  | "vitest"
  | "typescript"
  | "pytest"
  | "go-test"
  | "cargo"
  | "unknown";

export interface CiFailureItem {
  source: CiFailureSource;
  file?: string;
  line?: number;
  column?: number;
  symbol?: string;
  errorCode?: string;
  message: string;
  rootCauseSnippet: string;
  testName?: string;
}

export interface CiFixBrief {
  title: string;
  summary: string;
  failures: CiFailureItem[];
  suggestedFocusPaths: string[];
  /** Compact deterministic prompt suitable for an auto-fix agent. */
  fixPrompt: string;
  sourcesDetected: CiFailureSource[];
}

export interface BuildCiFixBriefOptions {
  /** Optional semantic diff to cross-link failure files with recent edits. */
  diff?: SemanticGroupedDiff;
  /** Soft cap for the generated fix prompt (default 3500 chars). */
  maxPromptChars?: number;
  /** Job / workflow name from GitHub Actions when known. */
  jobName?: string;
}

const LARGE_HUNK_LINE_THRESHOLD = 80;
const LAYER_ORDER: SemanticDiffLayer[] = [
  "core-logic",
  "types-contracts",
  "tests",
  "config-build",
  "docs",
  "other",
];

// ---------------------------------------------------------------------------
// Diff layer classification
// ---------------------------------------------------------------------------

export function classifyDiffLayer(filePath: string): SemanticDiffLayer {
  const normalized = filePath.replace(/\\/gu, "/");
  const base = normalized.split("/").pop() ?? normalized;

  if (
    /(^|\/)(?:__)?tests?(?:\/|$)/u.test(normalized) ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(base) ||
    /(?:^|\/)test_[^/]+\.py$/u.test(normalized) ||
    /_test\.go$/u.test(base) ||
    /(?:^|\/)tests?\.[jt]s$/u.test(normalized) ||
    /(?:^|\/)conftest\.py$/u.test(normalized)
  ) {
    return "tests";
  }

  if (
    /(?:^|\/)(?:types|contracts|schemas?)(?:\/|$)/u.test(normalized) ||
    /\.d\.ts$/u.test(base) ||
    /\bschema\b/iu.test(base) ||
    /\.proto$/u.test(base) ||
    /\.graphql$/u.test(base)
  ) {
    return "types-contracts";
  }

  if (
    /(?:^|\/)docs?(?:\/|$)/u.test(normalized) ||
    /\.(?:md|mdx|rst|adoc)$/iu.test(base) ||
    /^changelog/iu.test(base) ||
    /^readme/iu.test(base)
  ) {
    return "docs";
  }

  if (
    /(?:^|\/)\.github\//u.test(normalized) ||
    /(?:^|\/)(?:scripts?|build|ci)(?:\/|$)/u.test(normalized) ||
    /^(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb)$/u.test(base) ||
    /^(?:tsconfig.*\.json|vite\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|webpack\.config\.[cm]?[jt]s|eslint\.config\.[cm]?[jt]s|Cargo\.toml|Cargo\.lock|go\.mod|go\.sum|pyproject\.toml|setup\.py|Makefile|Dockerfile.*)$/u.test(
      base,
    ) ||
    /^\.env/u.test(base)
  ) {
    return "config-build";
  }

  if (
    /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|swift|c|cc|cpp|h|hpp)$/u.test(base)
  ) {
    return "core-logic";
  }

  return "other";
}

const SYMBOL_PATTERNS: RegExp[] = [
  /^\+\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][\w]*)/u,
  /^\+\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_][\w]*)\s*=/u,
  /^\+\s*(?:export\s+)?(?:class|interface|type|enum)\s+([A-Za-z_][\w]*)/u,
  /^\+\s*pub(?:\s*\([^)]*\))?\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z_][\w]*)/u,
  /^\+\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)\s*\(/u,
  /^\+\s*def\s+([A-Za-z_][\w]*)\s*\(/u,
  /^\+\s*fn\s+([A-Za-z_][\w]*)\s*(?:<|[(\[])/u,
  /^-\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][\w]*)/u,
  /^-\s*(?:export\s+)?(?:class|interface|type|enum)\s+([A-Za-z_][\w]*)/u,
  /^-\s*pub(?:\s*\([^)]*\))?\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z_][\w]*)/u,
  /^-\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)\s*\(/u,
  /^-\s*def\s+([A-Za-z_][\w]*)\s*\(/u,
];

export function extractTouchedSymbols(hunkLines: readonly string[]): string[] {
  const symbols: string[] = [];
  for (const line of hunkLines) {
    if (!line.startsWith("+") && !line.startsWith("-")) continue;
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    for (const pattern of SYMBOL_PATTERNS) {
      const match = line.match(pattern);
      if (match?.[1] && !symbols.includes(match[1])) {
        symbols.push(match[1]);
      }
    }
  }
  return symbols;
}

function detectFileRiskFlags(input: {
  path: string;
  status: SemanticDiffFile["status"];
  layer: SemanticDiffLayer;
  hunks: SemanticDiffHunk[];
  additions: number;
  deletions: number;
}): SemanticRiskFlag[] {
  const flags: SemanticRiskFlag[] = [];
  if (input.status === "deleted") flags.push("deleted-file");
  if (
    input.layer === "tests" &&
    (input.status === "deleted" ||
      input.hunks.some((h) =>
        h.lines.some(
          (line) =>
            /^-\s*(?:(?:it|test|describe|def test_|fn test_|#\[test\]|func Test))/u.test(
              line,
            ),
        ),
      ))
  ) {
    flags.push("deleted-test");
  }
  if (input.hunks.some((h) => h.lines.length >= LARGE_HUNK_LINE_THRESHOLD)) {
    flags.push("large-hunk");
  }
  if (
    input.layer === "types-contracts" &&
    (input.deletions > 0 ||
      input.hunks.some((h) =>
        h.lines.some((line) => /^[-+]\s*(?:export\s+)?(?:type|interface|enum)\b/u.test(line)),
      ))
  ) {
    flags.push("public-api-break");
    flags.push("schema-change");
  }
  if (
    /(?:^|\/)(?:package\.json|Cargo\.toml|go\.mod|pyproject\.toml)$/u.test(
      input.path.replace(/\\/gu, "/"),
    ) &&
    input.hunks.some((h) =>
      h.lines.some(
        (line) =>
          /^\+\s*["'][^"']+["']\s*:/u.test(line) ||
          /^\+\s*(?:[\w-]+)\s*=/u.test(line) ||
          /^\+\s*require\s+/u.test(line),
      ),
    )
  ) {
    flags.push("new-dependency");
  }
  if (
    input.layer === "config-build" &&
    /(?:^|\/)\.github\//u.test(input.path.replace(/\\/gu, "/"))
  ) {
    flags.push("ci-config-change");
  }
  // Export removals in core logic also count as public API risk.
  if (
    input.layer === "core-logic" &&
    input.hunks.some((h) =>
      h.lines.some((line) =>
        /^-\s*export\s+(?:async\s+)?(?:function|class|const|type|interface)\b/u.test(line),
      ),
    )
  ) {
    flags.push("public-api-break");
  }
  return [...new Set(flags)];
}

function parseUnifiedDiffFiles(diffText: string): Array<{
  headerPaths: { oldPath: string; newPath: string };
  status: SemanticDiffFile["status"];
  hunks: SemanticDiffHunk[];
}> {
  const normalized = diffText.replace(/\r\n/gu, "\n");
  const chunks = normalized.split(/^diff --git /mu).filter((part) => part.trim());
  const files: Array<{
    headerPaths: { oldPath: string; newPath: string };
    status: SemanticDiffFile["status"];
    hunks: SemanticDiffHunk[];
  }> = [];

  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    const first = lines[0] ?? "";
    const pathMatch = first.match(/^a\/(.+?)\s+b\/(.+)$/u);
    let oldPath = pathMatch?.[1] ?? "";
    let newPath = pathMatch?.[2] ?? "";
    let status: SemanticDiffFile["status"] = "modified";

    for (const line of lines) {
      if (line.startsWith("new file mode")) status = "added";
      if (line.startsWith("deleted file mode")) status = "deleted";
      if (line.startsWith("rename from ")) {
        status = "renamed";
        oldPath = line.slice("rename from ".length).trim() || oldPath;
      }
      if (line.startsWith("rename to ")) {
        status = "renamed";
        newPath = line.slice("rename to ".length).trim() || newPath;
      }
      if (line.startsWith("--- ")) {
        const raw = line.slice(4).trim();
        if (raw !== "/dev/null") oldPath = raw.replace(/^a\//u, "");
      }
      if (line.startsWith("+++ ")) {
        const raw = line.slice(4).trim();
        if (raw !== "/dev/null") newPath = raw.replace(/^b\//u, "");
      }
    }

    const hunks: SemanticDiffHunk[] = [];
    let current: SemanticDiffHunk | null = null;
    for (const line of lines) {
      const hunkHeader = line.match(
        /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s@@(.*)$/u,
      );
      if (hunkHeader) {
        if (current) hunks.push(current);
        current = {
          oldStart: Number(hunkHeader[1]),
          oldLines: Number(hunkHeader[2] ?? "1"),
          newStart: Number(hunkHeader[3]),
          newLines: Number(hunkHeader[4] ?? "1"),
          header: line,
          lines: [],
        };
        continue;
      }
      if (!current) continue;
      if (
        line.startsWith("+") ||
        line.startsWith("-") ||
        line.startsWith(" ") ||
        line === "\\ No newline at end of file"
      ) {
        current.lines.push(line);
      }
    }
    if (current) hunks.push(current);

    if (!oldPath && !newPath) continue;
    files.push({
      headerPaths: {
        oldPath: oldPath || newPath,
        newPath: newPath || oldPath,
      },
      status,
      hunks,
    });
  }

  return files;
}

export function parseSemanticGroupedDiff(diffText: string): SemanticGroupedDiff {
  const parsed = parseUnifiedDiffFiles(diffText);
  const files: SemanticDiffFile[] = [];

  for (const file of parsed) {
    const path =
      file.status === "deleted"
        ? file.headerPaths.oldPath
        : file.headerPaths.newPath;
    const layer = classifyDiffLayer(path);
    let additions = 0;
    let deletions = 0;
    const symbolSet: string[] = [];
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
        if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
      }
      for (const symbol of extractTouchedSymbols(hunk.lines)) {
        if (!symbolSet.includes(symbol)) symbolSet.push(symbol);
      }
    }
    const riskFlags = detectFileRiskFlags({
      path,
      status: file.status,
      layer,
      hunks: file.hunks,
      additions,
      deletions,
    });

    const entry: SemanticDiffFile = {
      path,
      status: file.status,
      layer,
      symbols: symbolSet,
      riskFlags,
      additions,
      deletions,
      hunks: file.hunks,
    };
    if (
      file.status === "renamed" &&
      file.headerPaths.oldPath !== file.headerPaths.newPath
    ) {
      entry.oldPath = file.headerPaths.oldPath;
    }
    files.push(entry);
  }

  const groups: SemanticDiffGroup[] = [];
  for (const layer of LAYER_ORDER) {
    const layerFiles = files.filter((file) => file.layer === layer);
    if (layerFiles.length === 0) continue;
    const symbols: string[] = [];
    const riskFlags: SemanticRiskFlag[] = [];
    let additions = 0;
    let deletions = 0;
    for (const file of layerFiles) {
      additions += file.additions;
      deletions += file.deletions;
      for (const symbol of file.symbols) {
        if (!symbols.includes(symbol)) symbols.push(symbol);
      }
      for (const flag of file.riskFlags) {
        if (!riskFlags.includes(flag)) riskFlags.push(flag);
      }
    }
    groups.push({
      layer,
      files: layerFiles,
      symbols,
      riskFlags,
      additions,
      deletions,
    });
  }

  const allSymbols: string[] = [];
  const allRiskFlags: SemanticRiskFlag[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const file of files) {
    totalAdditions += file.additions;
    totalDeletions += file.deletions;
    for (const symbol of file.symbols) {
      if (!allSymbols.includes(symbol)) allSymbols.push(symbol);
    }
    for (const flag of file.riskFlags) {
      if (!allRiskFlags.includes(flag)) allRiskFlags.push(flag);
    }
  }

  return {
    files,
    groups,
    allSymbols,
    allRiskFlags,
    totalAdditions,
    totalDeletions,
  };
}

// ---------------------------------------------------------------------------
// CI failure parsing
// ---------------------------------------------------------------------------

function pushFailure(list: CiFailureItem[], item: CiFailureItem): void {
  const key = [
    item.source,
    item.file ?? "",
    item.line ?? "",
    item.errorCode ?? "",
    item.testName ?? "",
    item.message,
  ].join("\0");
  if (
    list.some(
      (existing) =>
        [
          existing.source,
          existing.file ?? "",
          existing.line ?? "",
          existing.errorCode ?? "",
          existing.testName ?? "",
          existing.message,
        ].join("\0") === key,
    )
  ) {
    return;
  }
  list.push(item);
}

function snippetAround(lines: readonly string[], index: number, radius = 2): string {
  const start = Math.max(0, index - radius);
  const end = Math.min(lines.length, index + radius + 1);
  return lines
    .slice(start, end)
    .map((line) => line.trimEnd())
    .join("\n")
    .slice(0, 400);
}

function detectSources(text: string): CiFailureSource[] {
  const sources: CiFailureSource[] = [];
  if (/##\[error\]/u.test(text) || /\bGitHub Actions\b/u.test(text) || /\bProcess completed with exit code\b/u.test(text)) {
    sources.push("github-actions");
  }
  if (
    /\bvitest\b/iu.test(text) ||
    (/\bTest Files\b/u.test(text) && /\bFAIL\b/u.test(text)) ||
    /^\s*(?:FAIL|✗|×|✕)\s+\S+\.(?:test|spec)\.[cm]?[jt]sx?\b/mu.test(text)
  ) {
    sources.push("vitest");
  }
  if (/\berror TS\d+\b/u.test(text)) {
    sources.push("typescript");
  }
  if (/\bpytest\b/iu.test(text) || /^FAILED\s+\S+::/mu.test(text)) {
    sources.push("pytest");
  }
  if (/\bgo test\b/iu.test(text) || /^--- FAIL:/mu.test(text)) {
    sources.push("go-test");
  }
  if (
    /\bcargo (?:test|check|build)\b/iu.test(text) ||
    /\berror\[E\d+\]/u.test(text) ||
    /\btest result:.*FAILED\b/iu.test(text)
  ) {
    sources.push("cargo");
  }
  if (sources.length === 0) sources.push("unknown");
  return sources;
}

export function parseCiFailureLog(rawLog: string): {
  sourcesDetected: CiFailureSource[];
  failures: CiFailureItem[];
} {
  const text = rawLog.replace(/\r\n/gu, "\n");
  const lines = text.split("\n");
  const sourcesDetected = detectSources(text);
  const failures: CiFailureItem[] = [];

  // TypeScript
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const ts = line.match(
      /^(.+?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/u,
    );
    if (ts) {
      const errorCode = ts[4];
      pushFailure(failures, {
        source: "typescript",
        file: ts[1]!.replace(/\\/gu, "/"),
        line: Number(ts[2]),
        column: Number(ts[3]),
        ...(errorCode !== undefined ? { errorCode } : {}),
        message: ts[5]!.trim(),
        rootCauseSnippet: snippetAround(lines, i),
      });
    }
  }

  // Vitest / Jest style assertion failures
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const failName = line.match(/^\s*(?:FAIL|✗|×|✕)\s+(.+?)(?:\s+\d+\s*ms)?$/u);
    if (failName) {
      let file: string | undefined;
      let testName = failName[1]!.trim();
      // Look back for file path.
      for (let j = i; j >= Math.max(0, i - 12); j -= 1) {
        const maybeFile = lines[j]!.match(
          /(?:FAIL|❯)\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)/u,
        );
        if (maybeFile) {
          file = maybeFile[1]!.replace(/\\/gu, "/");
          break;
        }
      }
      const assertion = lines
        .slice(i, Math.min(lines.length, i + 20))
        .find(
          (entry) =>
            /AssertionError|Expected:|Received:|expected|toBe|toEqual/iu.test(
              entry,
            ),
        );
      pushFailure(failures, {
        source: "vitest",
        ...(file !== undefined ? { file } : {}),
        testName,
        message: assertion?.trim() || `test failed: ${testName}`,
        rootCauseSnippet: snippetAround(lines, i, 4),
      });
    }
  }

  // Pytest
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const failed = line.match(/^FAILED\s+(\S+)(?:\s+-\s+(.+))?$/u);
    if (failed) {
      const nodeId = failed[1]!;
      const [filePart, ...rest] = nodeId.split("::");
      const symbol = rest.length > 0 ? rest[rest.length - 1] : undefined;
      pushFailure(failures, {
        source: "pytest",
        file: (filePart ?? nodeId).replace(/\\/gu, "/"),
        ...(symbol !== undefined ? { symbol, testName: symbol } : {}),
        message: (failed[2] ?? `FAILED ${nodeId}`).trim(),
        rootCauseSnippet: snippetAround(lines, i, 5),
      });
    }
    const pyFile = line.match(
      /^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(\S+))?/u,
    );
    if (pyFile && /Error|Exception|assert/iu.test(lines.slice(i, i + 6).join("\n"))) {
      pushFailure(failures, {
        source: "pytest",
        file: pyFile[1]!.replace(/\\/gu, "/"),
        line: Number(pyFile[2]),
        ...(pyFile[3] !== undefined ? { symbol: pyFile[3] } : {}),
        message: lines
          .slice(i, i + 6)
          .find((entry) => /Error|Exception|assert/iu.test(entry))
          ?.trim() || "pytest failure",
        rootCauseSnippet: snippetAround(lines, i, 4),
      });
    }
  }

  // Go test
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const fail = line.match(/^--- FAIL:\s+(\S+)/u);
    if (fail) {
      let file: string | undefined;
      let lineNo: number | undefined;
      for (let j = i; j < Math.min(lines.length, i + 30); j += 1) {
        const loc = lines[j]!.match(/^\s*(\S+\.go):(\d+):/u);
        if (loc) {
          file = loc[1]!.replace(/\\/gu, "/");
          lineNo = Number(loc[2]);
          break;
        }
      }
      const testName = fail[1];
      pushFailure(failures, {
        source: "go-test",
        ...(file !== undefined ? { file } : {}),
        ...(lineNo !== undefined ? { line: lineNo } : {}),
        ...(testName !== undefined ? { symbol: testName, testName } : {}),
        message: `go test failed: ${testName ?? "unknown"}`,
        rootCauseSnippet: snippetAround(lines, i, 6),
      });
    }
  }

  // Cargo / rustc
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const rustc = line.match(
      /^error(?:\[(E\d+)\])?:\s+(.+)$/u,
    );
    if (rustc) {
      let file: string | undefined;
      let lineNo: number | undefined;
      for (let j = i; j < Math.min(lines.length, i + 8); j += 1) {
        const loc = lines[j]!.match(/^\s+-->\s+(\S+):(\d+):(\d+)/u);
        if (loc) {
          file = loc[1]!.replace(/\\/gu, "/");
          lineNo = Number(loc[2]);
          break;
        }
      }
      pushFailure(failures, {
        source: "cargo",
        ...(file !== undefined ? { file } : {}),
        ...(lineNo !== undefined ? { line: lineNo } : {}),
        ...(rustc[1] !== undefined ? { errorCode: rustc[1] } : {}),
        message: rustc[2]!.trim(),
        rootCauseSnippet: snippetAround(lines, i, 5),
      });
    }
    const cargoTest = line.match(/^test\s+(\S+)\s+\.\.\.\s+FAILED$/u);
    if (cargoTest) {
      const testName = cargoTest[1];
      pushFailure(failures, {
        source: "cargo",
        ...(testName !== undefined ? { symbol: testName, testName } : {}),
        message: `cargo test failed: ${testName ?? "unknown"}`,
        rootCauseSnippet: snippetAround(lines, i, 4),
      });
    }
  }

  // GitHub Actions error annotations
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const gha = line.match(
      /^##\[error\](?:([^\n]+?):(\d+)(?::(\d+))?:?\s+)?(.+)$/u,
    );
    if (gha) {
      pushFailure(failures, {
        source: "github-actions",
        ...(gha[1] ? { file: gha[1].replace(/\\/gu, "/") } : {}),
        ...(gha[2] ? { line: Number(gha[2]) } : {}),
        ...(gha[3] ? { column: Number(gha[3]) } : {}),
        message: gha[4]!.trim(),
        rootCauseSnippet: snippetAround(lines, i, 3),
      });
    }
  }

  return { sourcesDetected, failures };
}

function uniquePaths(failures: readonly CiFailureItem[]): string[] {
  const paths: string[] = [];
  for (const failure of failures) {
    if (failure.file && !paths.includes(failure.file)) paths.push(failure.file);
  }
  return paths;
}

export function buildCiFixBrief(
  rawLog: string,
  options: BuildCiFixBriefOptions = {},
): CiFixBrief {
  const maxPromptChars = options.maxPromptChars ?? 3500;
  const parsed = parseCiFailureLog(rawLog);
  const failures = parsed.failures.slice(0, 40);
  const suggestedFocusPaths = uniquePaths(failures);

  if (options.diff) {
    for (const file of options.diff.files) {
      if (
        suggestedFocusPaths.includes(file.path) ||
        failures.some((failure) => failure.file === file.path)
      ) {
        continue;
      }
      if (
        file.layer === "core-logic" ||
        file.layer === "types-contracts" ||
        file.riskFlags.includes("public-api-break")
      ) {
        // Prefer recently touched related paths when failures lack file refs.
        if (suggestedFocusPaths.length < 8) {
          suggestedFocusPaths.push(file.path);
        }
      }
    }
  }

  const sourceLabel = parsed.sourcesDetected.join(", ");
  const title =
    failures.length === 0
      ? "CI failure (unparsed)"
      : `CI auto-fix: ${failures.length} structured failure${failures.length === 1 ? "" : "s"}`;

  const summaryParts = [
    `Detected sources: ${sourceLabel}.`,
    `Structured failures: ${failures.length}.`,
  ];
  if (options.jobName) summaryParts.unshift(`Job: ${options.jobName}.`);
  if (options.diff) {
    summaryParts.push(
      `Recent diff: ${options.diff.files.length} files, +${options.diff.totalAdditions}/-${options.diff.totalDeletions}, risks=${options.diff.allRiskFlags.join("|") || "none"}.`,
    );
  }
  const summary = summaryParts.join(" ");

  const lines: string[] = [];
  lines.push("You are fixing a deterministic CI failure. Apply the smallest correct patch.");
  lines.push("");
  lines.push(`## Summary`);
  lines.push(summary);
  lines.push("");
  lines.push("## Failures");
  if (failures.length === 0) {
    lines.push("- (no structured failures parsed; inspect the raw tail below)");
  } else {
    for (const [index, failure] of failures.entries()) {
      const loc = [
        failure.file,
        failure.line !== undefined ? String(failure.line) : undefined,
        failure.column !== undefined ? String(failure.column) : undefined,
      ]
        .filter(Boolean)
        .join(":");
      lines.push(
        `${index + 1}. [${failure.source}] ${loc || "(no location)"}` +
          (failure.errorCode ? ` ${failure.errorCode}` : "") +
          (failure.symbol ? ` symbol=${failure.symbol}` : "") +
          (failure.testName ? ` test=${failure.testName}` : ""),
      );
      lines.push(`   message: ${failure.message}`);
      lines.push("   root-cause:");
      for (const snippetLine of failure.rootCauseSnippet.split("\n").slice(0, 6)) {
        lines.push(`   | ${snippetLine}`);
      }
    }
  }

  if (suggestedFocusPaths.length > 0) {
    lines.push("");
    lines.push("## Focus paths");
    for (const path of suggestedFocusPaths.slice(0, 12)) {
      lines.push(`- ${path}`);
    }
  }

  if (options.diff && options.diff.groups.length > 0) {
    lines.push("");
    lines.push("## Semantic diff groups");
    for (const group of options.diff.groups) {
      lines.push(
        `- ${group.layer}: ${group.files.map((file) => file.path).join(", ")}` +
          (group.riskFlags.length ? ` [${group.riskFlags.join(", ")}]` : ""),
      );
    }
  }

  lines.push("");
  lines.push("## Constraints");
  lines.push("- Do not weaken or delete failing tests unless they are clearly wrong.");
  lines.push("- Prefer fixing production code over changing assertions.");
  lines.push("- Keep the patch scoped to the listed focus paths when possible.");
  lines.push("- Return a brief explanation after the fix.");

  let fixPrompt = lines.join("\n");
  if (fixPrompt.length > maxPromptChars) {
    fixPrompt = `${fixPrompt.slice(0, Math.max(0, maxPromptChars - 20)).trimEnd()}\n…[truncated]`;
  }

  return {
    title,
    summary,
    failures,
    suggestedFocusPaths,
    fixPrompt,
    sourcesDetected: parsed.sourcesDetected,
  };
}
