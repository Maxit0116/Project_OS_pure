/**
 * Milestone X9-B — Unified 10-language structured compiler & test diagnostic parser.
 *
 * Zero-dependency, deterministic normalization of compiler / typechecker / test
 * stderr+stdout into a compact schema coding agents can consume without extra
 * read/grep turns. Builds on the X8-D language registry foundation.
 */

import { languageForSourcePath } from "./language-registry.js";
import type { SupportedLanguage } from "./types.js";

/** Alias matching the X9-B public schema name. */
export type SupportedLanguageId = SupportedLanguage;

export type DiagnosticSeverity = "error" | "warning" | "failure";

export interface StructuredDiagnostic {
  language: SupportedLanguageId | "unknown";
  tool: string;
  severity: DiagnosticSeverity;
  filePath?: string;
  line?: number;
  column?: number;
  code?: string;
  symbol?: string;
  message: string;
  expected?: string;
  received?: string;
}

export interface ParseVerificationDiagnosticsOptions {
  workspaceRoot?: string;
  languageHint?: string;
  maxDiagnostics?: number;
}

export interface DiagnosticsSummary {
  total: number;
  shown: number;
  truncated: boolean;
  errorCount: number;
  warningCount: number;
  failureCount: number;
  text: string;
  diagnostics: StructuredDiagnostic[];
}

const DEFAULT_MAX_DIAGNOSTICS = 40;
const SUMMARY_MAX_LINES = 24;
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u009b[[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/gu;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

function normalizeSlashes(path: string): string {
  return path.replace(/\\/g, "/");
}

/** Workspace-relative forward-slash path when resolvable. */
export function normalizeDiagnosticFilePath(
  file: string,
  workspaceRoot?: string,
): string {
  let path = normalizeSlashes(file.trim()).replace(/^file:\/\//u, "");
  if (workspaceRoot) {
    const root = normalizeSlashes(workspaceRoot).replace(/\/+$/u, "");
    const rootLower = root.toLowerCase();
    const pathLower = path.toLowerCase();
    if (pathLower === rootLower) return "";
    if (pathLower.startsWith(`${rootLower}/`)) {
      path = path.slice(root.length).replace(/^\//u, "");
    }
  }
  path = path.replace(/^\.\//u, "");
  // Windows absolute without workspace match → prefer project-relative tail
  if (/^[A-Za-z]:\//u.test(path)) {
    const idx = path.search(
      /\/(?:src|lib|test|tests|pkg|packages|app|apps|cmd|internal|Sources|Tests)\//iu,
    );
    if (idx >= 0) path = path.slice(idx + 1);
  }
  return path;
}

function finalizePath(file: string | undefined, workspaceRoot?: string): string | undefined {
  if (!file) return undefined;
  const normalized = normalizeDiagnosticFilePath(file, workspaceRoot);
  return normalized || undefined;
}

function languageFromPath(filePath: string | undefined): SupportedLanguageId {
  if (!filePath) return "unknown";
  return languageForSourcePath(filePath);
}

function coerceLanguageHint(hint: string | undefined): SupportedLanguageId | undefined {
  if (!hint) return undefined;
  const normalized = hint.trim().toLowerCase();
  const aliases: Record<string, SupportedLanguageId> = {
    ts: "typescript",
    typescript: "typescript",
    js: "javascript",
    javascript: "javascript",
    node: "javascript",
    py: "python",
    python: "python",
    go: "go",
    golang: "go",
    rs: "rust",
    rust: "rust",
    java: "java",
    cpp: "cpp",
    "c++": "cpp",
    cxx: "cpp",
    c: "c",
    cs: "csharp",
    csharp: "csharp",
    "c#": "csharp",
    php: "php",
    swift: "swift",
  };
  return aliases[normalized];
}

function parseIntSafe(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined;
}

function diagnosticKey(d: StructuredDiagnostic): string {
  return [
    d.language,
    d.tool,
    d.severity,
    d.filePath ?? "",
    d.line ?? "",
    d.column ?? "",
    d.code ?? "",
    d.message,
    d.expected ?? "",
    d.received ?? "",
  ].join("\u0000");
}

function dedupeDiagnostics(
  items: StructuredDiagnostic[],
): StructuredDiagnostic[] {
  const seen = new Set<string>();
  const out: StructuredDiagnostic[] = [];
  for (const item of items) {
    const key = diagnosticKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function extractAssertionDiff(block: string): {
  expected?: string;
  received?: string;
} {
  const expectedMatch =
    /(?:^|\n)\s*(?:Expected|expected)(?:\s*(?:value|result)?)?\s*[:=]\s*(.+?)(?:\n|$)/u.exec(
      block,
    ) ??
    /(?:^|\n)\s*-\s*Expected\s*[:=]?\s*(.+?)(?:\n|$)/u.exec(block) ??
    /expected\s+(.+?)\s+(?:to\s+be|to\s+equal|but\s+got|got)\s+(.+?)(?:\n|$)/iu.exec(
      block,
    );
  const receivedMatch =
    /(?:^|\n)\s*(?:Received|received|Actual|actual|Got|got)(?:\s*(?:value|result)?)?\s*[:=]\s*(.+?)(?:\n|$)/u.exec(
      block,
    ) ?? /(?:^|\n)\s*\+\s*Received\s*[:=]?\s*(.+?)(?:\n|$)/u.exec(block);

  if (expectedMatch && expectedMatch[2] !== undefined && !receivedMatch) {
    const expected = expectedMatch[1]?.trim();
    const received = expectedMatch[2]?.trim();
    return {
      ...(expected ? { expected } : {}),
      ...(received ? { received } : {}),
    };
  }
  const expected = expectedMatch?.[1]?.trim();
  const received = receivedMatch?.[1]?.trim();
  return {
    ...(expected ? { expected } : {}),
    ...(received ? { received } : {}),
  };
}

/** Input shape that allows `undefined` for optional fields (stripped in pushDiag). */
type DiagnosticDraft = {
  language: SupportedLanguageId | "unknown";
  tool: string;
  severity: DiagnosticSeverity;
  filePath?: string | undefined;
  line?: number | undefined;
  column?: number | undefined;
  code?: string | undefined;
  symbol?: string | undefined;
  message: string;
  expected?: string | undefined;
  received?: string | undefined;
};

function pushDiag(
  out: StructuredDiagnostic[],
  partial: DiagnosticDraft,
  workspaceRoot?: string,
): void {
  const filePath = finalizePath(partial.filePath, workspaceRoot);
  const language =
    partial.language !== "unknown"
      ? partial.language
      : languageFromPath(filePath);
  const diag: StructuredDiagnostic = {
    language,
    tool: partial.tool,
    severity: partial.severity,
    message: partial.message.trim() || "diagnostic",
  };
  if (filePath) diag.filePath = filePath;
  if (partial.line != null) diag.line = partial.line;
  if (partial.column != null) diag.column = partial.column;
  if (partial.code) diag.code = partial.code;
  if (partial.symbol) diag.symbol = partial.symbol;
  if (partial.expected != null && partial.expected !== "") {
    diag.expected = partial.expected;
  }
  if (partial.received != null && partial.received !== "") {
    diag.received = partial.received;
  }
  out.push(diag);
}

// ---------------------------------------------------------------------------
// TypeScript / JavaScript — tsc, vitest, jest, node --test
// ---------------------------------------------------------------------------

const TSC_PAREN_RE =
  /^(?<file>[^\s(].*?)\((?<line>\d+),(?<col>\d+)\):\s*(?<severity>error|warning|info|suggestion)\s+(?<code>TS\d+):\s*(?<message>.*)$/u;
const TSC_COLON_RE =
  /^(?<file>[^:\n]+):(?<line>\d+):(?<col>\d+)\s*-\s*(?<severity>error|warning|info)\s+(?<code>TS\d+):\s*(?<message>.*)$/u;

const VITEST_FAIL_RE =
  /^FAIL\s+(?<file>[^\s]+?\.(?:test|spec)\.[^\s]+)/u;
const VITEST_LOC_RE =
  /(?:❯|at)\s+(?<file>[^\s:]+\.(?:[jt]sx?|mjs|cjs|mts|cts)):(?<line>\d+)(?::(?<col>\d+))?/u;
const JEST_FAIL_RE =
  /^●\s+(?<message>.+)$/u;
const NODE_TEST_FAIL_RE =
  /^(?:not ok|# Subtest:|✖|×)\s+(?<message>.+)$/u;
const NODE_TEST_LOC_RE =
  /^\s+at\s+.*?\((?<file>[^):\n]+\.(?:[cm]?[jt]sx?|mjs)):(?<line>\d+)(?::(?<col>\d+))?\)/u;

function parseTscJs(
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  for (const line of lines) {
    const match = TSC_PAREN_RE.exec(line) ?? TSC_COLON_RE.exec(line);
    if (!match?.groups) continue;
    const sev = (match.groups.severity ?? "error").toLowerCase();
    pushDiag(
      out,
      {
        language: languageFromPath(match.groups.file),
        tool: "tsc",
        severity: sev === "warning" || sev === "info" || sev === "suggestion" ? "warning" : "error",
        filePath: match.groups.file,
        line: parseIntSafe(match.groups.line),
        column: parseIntSafe(match.groups.col),
        code: match.groups.code,
        message: match.groups.message ?? "",
      },
      workspaceRoot,
    );
  }
}

function parseVitestJestNode(
  text: string,
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  let pendingMessage: string | undefined;
  let pendingDiff = extractAssertionDiff(text);
  const failHeaders: { file: string; message: string }[] = [];
  let tool: string = "vitest";
  if (/\bPASS\b|\bFAIL\b|●\s|Jest/u.test(text) && /jest/iu.test(text)) {
    tool = "jest";
  } else if (/# Subtest:|node:test|not ok \d+/u.test(text)) {
    tool = "node --test";
  } else if (/FAIL\s+|❯|AssertionError/u.test(text)) {
    tool = "vitest";
  } else if (/●\s+/u.test(text)) {
    tool = "jest";
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fail = VITEST_FAIL_RE.exec(line);
    if (fail?.groups?.file) {
      failHeaders.push({ file: fail.groups.file, message: line.trim() });
    }

    const assertLine =
      /^\s*(?:AssertionError|Error):\s*(?<message>.+)$/u.exec(line) ??
      JEST_FAIL_RE.exec(line) ??
      NODE_TEST_FAIL_RE.exec(line);
    if (assertLine?.groups?.message) {
      pendingMessage = assertLine.groups.message.trim();
      const window = lines.slice(i, i + 12).join("\n");
      pendingDiff = extractAssertionDiff(window);
    }

    // Jest / Vitest Expected/Received blocks
    if (/^\s*Expected:/u.test(line) || /^\s*-\s*Expected/u.test(line)) {
      const window = lines.slice(i, i + 8).join("\n");
      pendingDiff = extractAssertionDiff(window);
    }

    const loc =
      VITEST_LOC_RE.exec(line) ?? NODE_TEST_LOC_RE.exec(line);
    if (loc?.groups?.file) {
      const lang = languageFromPath(loc.groups.file);
      pushDiag(
        out,
        {
          language: lang === "unknown" ? "typescript" : lang,
          tool,
          severity: "failure",
          filePath: loc.groups.file,
          line: parseIntSafe(loc.groups.line),
          column: parseIntSafe(loc.groups.col),
          message: (pendingMessage ?? line.trim()) || "test failure",
          ...pendingDiff,
        },
        workspaceRoot,
      );
      pendingMessage = undefined;
      pendingDiff = {};
    }
  }

  if (
    out.filter((d) => d.tool === tool || d.tool === "vitest" || d.tool === "jest")
      .length === 0
  ) {
    for (const header of failHeaders) {
      pushDiag(
        out,
        {
          language: languageFromPath(header.file),
          tool,
          severity: "failure",
          filePath: header.file,
          message: header.message,
          ...extractAssertionDiff(text),
        },
        workspaceRoot,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Python — pytest, mypy, pyright, traceback
// ---------------------------------------------------------------------------

const PYTEST_FILE_RE =
  /^[E\s]*File\s+"(?<file>[^"]+\.py)",\s+line\s+(?<line>\d+)/u;
const PYTEST_FAIL_RE =
  /^(?<file>[^\s:]+\.py)(?::(?<line>\d+))?\s+(?:FAILED|ERROR)/u;
const PYTEST_SHORT_RE =
  /^(?<file>[^\s:]+\.py):(?<line>\d+):\s+(?<message>.+)$/u;
const MYPY_RE =
  /^(?<file>[^:\n]+?\.py):(?<line>\d+):(?:(?<col>\d+):)?\s*(?<severity>error|warning|note):\s*(?<message>.*?)\s*(?:\[(?<code>[^\]]+)\])?\s*$/u;
const PYRIGHT_RE =
  /^(?<file>[^:\n]+?\.pyi?):(?<line>\d+):(?<col>\d+)\s+-\s+(?<severity>error|warning|information):\s*(?<message>.*?)(?:\s+\((?<code>[A-Za-z0-9]+)\))?\s*$/u;
const PY_TB_RE =
  /^\s*File\s+"(?<file>[^"]+\.py)",\s+line\s+(?<line>\d+)(?:,\s+in\s+(?<symbol>\S+))?/u;

function parsePython(
  text: string,
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  let pendingTb: { file: string; line?: number; symbol?: string } | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    const mypy = MYPY_RE.exec(line);
    if (mypy?.groups && !/pyright/iu.test(line)) {
      // Prefer pyright regex when both could match — check pyright first below
      const pyright = PYRIGHT_RE.exec(line);
      if (pyright?.groups) {
        const sev = (pyright.groups.severity ?? "error").toLowerCase();
        pushDiag(
          out,
          {
            language: "python",
            tool: "pyright",
            severity: sev === "warning" || sev === "information" ? "warning" : "error",
            filePath: pyright.groups.file,
            line: parseIntSafe(pyright.groups.line),
            column: parseIntSafe(pyright.groups.col),
            code: pyright.groups.code,
            message: pyright.groups.message ?? "",
          },
          workspaceRoot,
        );
        continue;
      }
      const sev = (mypy.groups.severity ?? "error").toLowerCase();
      if (sev === "note") continue;
      pushDiag(
        out,
        {
          language: "python",
          tool: "mypy",
          severity: sev === "warning" ? "warning" : "error",
          filePath: mypy.groups.file,
          line: parseIntSafe(mypy.groups.line),
          column: parseIntSafe(mypy.groups.col),
          code: mypy.groups.code,
          message: mypy.groups.message ?? "",
        },
        workspaceRoot,
      );
      continue;
    }

    const pyrightOnly = PYRIGHT_RE.exec(line);
    if (pyrightOnly?.groups) {
      const sev = (pyrightOnly.groups.severity ?? "error").toLowerCase();
      pushDiag(
        out,
        {
          language: "python",
          tool: "pyright",
          severity: sev === "warning" || sev === "information" ? "warning" : "error",
          filePath: pyrightOnly.groups.file,
          line: parseIntSafe(pyrightOnly.groups.line),
          column: parseIntSafe(pyrightOnly.groups.col),
          code: pyrightOnly.groups.code,
          message: pyrightOnly.groups.message ?? "",
        },
        workspaceRoot,
      );
      continue;
    }

    const tb = PY_TB_RE.exec(line) ?? PYTEST_FILE_RE.exec(line);
    if (tb?.groups?.file) {
      const next: { file: string; line?: number; symbol?: string } = {
        file: tb.groups.file,
      };
      const tbLine = parseIntSafe(tb.groups.line);
      if (tbLine != null) next.line = tbLine;
      if (tb.groups.symbol) next.symbol = tb.groups.symbol;
      pendingTb = next;
      continue;
    }

    if (pendingTb && /^(?:E\s+)?(?:\w*(?:Error|Exception|Failure)|assert )/u.test(line.trim())) {
      const msg = line.replace(/^E\s+/u, "").trim();
      const diff = extractAssertionDiff(lines.slice(Math.max(0, i - 6), i + 8).join("\n"));
      // pytest assertion rewrite often has + / - lines nearby
      pushDiag(
        out,
        {
          language: "python",
          tool: text.includes("pytest") || /FAILED|PASSED|===/u.test(text) ? "pytest" : "python",
          severity: "failure",
          filePath: pendingTb.file,
          line: pendingTb.line,
          symbol: pendingTb.symbol,
          message: msg,
          ...diff,
        },
        workspaceRoot,
      );
      pendingTb = undefined;
      continue;
    }

    const failed = PYTEST_FAIL_RE.exec(line);
    if (failed?.groups?.file) {
      pushDiag(
        out,
        {
          language: "python",
          tool: "pytest",
          severity: "failure",
          filePath: failed.groups.file,
          line: parseIntSafe(failed.groups.line),
          message: line.trim(),
        },
        workspaceRoot,
      );
    }
  }

  // pytest -q short summary lines when nothing else matched for that file
  if (!out.some((d) => d.tool === "pytest" || d.tool === "python")) {
    for (const line of lines) {
      const short = PYTEST_SHORT_RE.exec(line);
      if (short?.groups && /Error|assert|failed/iu.test(short.groups.message ?? "")) {
        pushDiag(
          out,
          {
            language: "python",
            tool: "pytest",
            severity: "failure",
            filePath: short.groups.file,
            line: parseIntSafe(short.groups.line),
            message: short.groups.message ?? "",
          },
          workspaceRoot,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Go — go build / go test
// ---------------------------------------------------------------------------

const GO_ERR_RE =
  /^(?<file>[^:\n]+\.go):(?<line>\d+)(?::(?<col>\d+))?:\s*(?<message>.+)$/u;
const GO_FAIL_RE =
  /^--- FAIL:\s+(?<symbol>\S+)\s+\([\d.]+s\)/u;
const GO_FAIL_PKG_RE =
  /^FAIL\s+(?<pkg>\S+)\s+/u;

function parseGo(
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  let currentFail: string | undefined;
  for (const line of lines) {
    const fail = GO_FAIL_RE.exec(line);
    if (fail?.groups?.symbol) {
      currentFail = fail.groups.symbol;
      continue;
    }
    const err = GO_ERR_RE.exec(line);
    if (err?.groups) {
      const msg = err.groups.message ?? "";
      // Skip go test verbose output that isn't an error (PASS lines etc.)
      if (/^(?:PASS|ok)\b/u.test(msg)) continue;
      const isTest =
        Boolean(currentFail) ||
        /\bError\b|panic:|assertion|expected/iu.test(msg) ||
        /_test\.go$/u.test(err.groups.file ?? "");
      pushDiag(
        out,
        {
          language: "go",
          tool: isTest ? "go" : "go",
          severity: isTest && currentFail ? "failure" : "error",
          filePath: err.groups.file,
          line: parseIntSafe(err.groups.line),
          column: parseIntSafe(err.groups.col),
          symbol: currentFail,
          message: currentFail ? `${currentFail}: ${msg}` : msg,
        },
        workspaceRoot,
      );
      continue;
    }
    const pkgFail = GO_FAIL_PKG_RE.exec(line);
    if (pkgFail && !out.some((d) => d.language === "go")) {
      pushDiag(
        out,
        {
          language: "go",
          tool: "go",
          severity: "failure",
          message: line.trim(),
          symbol: pkgFail.groups?.pkg,
        },
        workspaceRoot,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Rust — cargo / rustc / cargo test
// ---------------------------------------------------------------------------

const RUST_ERROR_RE =
  /^(?<severity>error|warning)(?:\[(?<code>E\d+)\])?:\s*(?<message>.*)$/u;
const RUST_LOC_RE =
  /^\s*-->\s+(?<file>[^:\n]+\.rs):(?<line>\d+):(?<col>\d+)\s*$/u;
const RUST_TEST_FAIL_RE =
  /^test\s+(?<symbol>\S+)\s+\.\.\.\s+FAILED/u;

function parseRust(
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  let pending: {
    severity: DiagnosticSeverity;
    code?: string;
    message: string;
  } | null = null;
  let testFailures: string[] = [];

  for (const line of lines) {
    const testFail = RUST_TEST_FAIL_RE.exec(line);
    if (testFail?.groups?.symbol) {
      testFailures.push(testFail.groups.symbol);
    }

    const hdr = RUST_ERROR_RE.exec(line);
    if (hdr?.groups) {
      const next: {
        severity: DiagnosticSeverity;
        code?: string;
        message: string;
      } = {
        severity: hdr.groups.severity === "warning" ? "warning" : "error",
        message: hdr.groups.message ?? "",
      };
      if (hdr.groups.code) next.code = hdr.groups.code;
      pending = next;
      continue;
    }
    const loc = RUST_LOC_RE.exec(line);
    if (loc?.groups && pending) {
      pushDiag(
        out,
        {
          language: "rust",
          tool: pending.code || /error|warning/u.test(pending.message) ? "cargo" : "cargo",
          severity: pending.severity,
          filePath: loc.groups.file,
          line: parseIntSafe(loc.groups.line),
          column: parseIntSafe(loc.groups.col),
          code: pending.code,
          message: pending.message,
        },
        workspaceRoot,
      );
      pending = null;
      continue;
    }

    // cargo test assertion panics
    const panicLoc =
      /^\s*(?:thread .+? panicked at (?<file>[^:\n]+\.rs):(?<line>\d+):(?<col>\d+))/u.exec(
        line,
      ) ??
      /^\s*-->\s+(?<file>[^:\n]+\.rs):(?<line>\d+):(?<col>\d+)/u.exec(line);
    if (panicLoc?.groups && /panicked|left:|right:|assertion/iu.test(lines.join("\n"))) {
      // handled via left/right below when we see assertion text
    }
  }

  // Assertion left/right for cargo test
  const left = /left:\s*(?<v>.+)/u.exec(lines.join("\n"));
  const right = /right:\s*(?<v>.+)/u.exec(lines.join("\n"));
  const panicAt =
    /panicked at (?<file>[^:\n]+\.rs):(?<line>\d+):(?<col>\d+)/u.exec(
      lines.join("\n"),
    );
  if (panicAt?.groups) {
    const symbol = testFailures[0];
    pushDiag(
      out,
      {
        language: "rust",
        tool: "cargo test",
        severity: "failure",
        filePath: panicAt.groups.file,
        line: parseIntSafe(panicAt.groups.line),
        column: parseIntSafe(panicAt.groups.col),
        symbol,
        message: symbol
          ? `test ${symbol} failed`
          : "cargo test assertion failed",
        ...(right?.groups?.v ? { expected: right.groups.v.trim() } : {}),
        ...(left?.groups?.v ? { received: left.groups.v.trim() } : {}),
      },
      workspaceRoot,
    );
  } else if (testFailures.length > 0 && !out.some((d) => d.tool === "cargo test")) {
    for (const symbol of testFailures) {
      pushDiag(
        out,
        {
          language: "rust",
          tool: "cargo test",
          severity: "failure",
          symbol,
          message: `test ${symbol} failed`,
        },
        workspaceRoot,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Java — javac / Maven / Gradle / JUnit
// ---------------------------------------------------------------------------

const JAVA_ERR_RE =
  /^(?<file>[^:\n]+\.java):(?<line>\d+):\s*(?<severity>error|warning):\s*(?<message>.*)$/u;
const JAVA_SYMBOL_RE = /^\s*symbol:\s*(?:class|method|variable)\s+(?<symbol>\S+)/u;
const JUNIT_FAIL_RE =
  /^(?<symbol>\S+)\((?<file>[^)]+)\)\s+Time elapsed:.*<<<\s*(?:FAILURE|ERROR)!/u;

function parseJava(
  text: string,
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  let lastJavaIdx = -1;
  const tool =
    /\[ERROR\]|mvn |maven/iu.test(text)
      ? "maven"
      : /gradle|FAILURE: Build failed/iu.test(text)
        ? "gradle"
        : "javac";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.replace(/^\[ERROR\]\s*/u, "");
    const err = JAVA_ERR_RE.exec(line);
    if (err?.groups) {
      pushDiag(
        out,
        {
          language: "java",
          tool,
          severity: err.groups.severity === "warning" ? "warning" : "error",
          filePath: err.groups.file,
          line: parseIntSafe(err.groups.line),
          message: err.groups.message ?? "",
        },
        workspaceRoot,
      );
      lastJavaIdx = out.length - 1;
      continue;
    }
    const sym = JAVA_SYMBOL_RE.exec(line);
    if (sym?.groups?.symbol && lastJavaIdx >= 0) {
      out[lastJavaIdx]!.symbol = sym.groups.symbol;
      lastJavaIdx = -1;
    }

    const junit = JUNIT_FAIL_RE.exec(line);
    if (junit?.groups) {
      pushDiag(
        out,
        {
          language: "java",
          tool: "junit",
          severity: "failure",
          filePath: junit.groups.file?.endsWith(".java")
            ? junit.groups.file
            : undefined,
          symbol: junit.groups.symbol,
          message: line.trim(),
        },
        workspaceRoot,
      );
    }
  }

  // JUnit stack frames — prefer frames whose file/symbol look like tests.
  if (/FAILURE|ERROR|AssertionFailedError|AssertionError|expected:/iu.test(text)) {
    const frames: {
      file: string;
      line?: number;
      symbol?: string;
      isTest: boolean;
    }[] = [];
    for (const line of lines) {
      const at =
        /^\s*at\s+(?<symbol>[\w.$]+)\((?<file>[^:)]+\.java):(?<line>\d+)\)/u.exec(
          line,
        );
      if (!at?.groups?.file) continue;
      const file = at.groups.file;
      const symbol = at.groups.symbol;
      const isTest =
        /Test/u.test(file) ||
        /\btest[A-Z_]/u.test(symbol ?? "") ||
        /\.Tests?\./u.test(symbol ?? "");
      const frame: {
        file: string;
        line?: number;
        symbol?: string;
        isTest: boolean;
      } = { file, isTest };
      const frameLine = parseIntSafe(at.groups.line);
      if (frameLine != null) frame.line = frameLine;
      if (symbol) frame.symbol = symbol;
      frames.push(frame);
    }
    const chosen =
      frames.find((f) => f.isTest) ??
      frames[0];
    if (chosen) {
      const already = out.some(
        (d) =>
          d.tool === "junit" &&
          d.filePath === finalizePath(chosen.file, workspaceRoot) &&
          d.line === chosen.line,
      );
      if (!already) {
        const diff = extractAssertionDiff(text);
        // Also pull JUnit "expected: <3> but was: <2>"
        const junitDiff =
          /expected:\s*<(?<expected>[^>]*)>\s*but was:\s*<(?<received>[^>]*)>/iu.exec(
            text,
          );
        pushDiag(
          out,
          {
            language: "java",
            tool: "junit",
            severity: "failure",
            filePath: chosen.file,
            line: chosen.line,
            symbol: chosen.symbol,
            message:
              diff.expected || junitDiff
                ? "assertion failed"
                : `test failure at ${chosen.symbol ?? chosen.file}`,
            ...(junitDiff?.groups?.expected
              ? { expected: junitDiff.groups.expected }
              : {}),
            ...(junitDiff?.groups?.received
              ? { received: junitDiff.groups.received }
              : {}),
            ...diff,
          },
          workspaceRoot,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// C / C++ — clang / gcc / CTest / GTest
// ---------------------------------------------------------------------------

const CLANG_GCC_RE =
  /^(?<file>[^:\n]+\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)):(?<line>\d+)(?::(?<col>\d+))?:\s*(?<severity>error|warning|fatal error|note):\s*(?<message>.*?)(?:\s*\[(?<code>-W[^\]]+)\])?\s*$/u;
const GTEST_FAIL_RE =
  /^(?<file>[^:\n]+\.(?:c|cc|cpp|cxx)):(?<line>\d+):\s*Failure/u;
const GTEST_EXPECT_RE =
  /^\s*Expected:\s*(?<expected>.+)\s*$/mu;
const GTEST_ACTUAL_RE =
  /^\s*(?:Actual|Which is):\s*(?<received>.+)\s*$/mu;
const CTEST_FAIL_RE =
  /^\d+\/\d+\s+Test\s+#\d+:\s+(?<symbol>\S+)\s+\.+\s*(?:Failed|\*\*\*Failed)/u;

function parseCandCpp(
  text: string,
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  const tool = /clang\+\+|clang/iu.test(text)
    ? text.includes("clang++")
      ? "clang++"
      : "clang"
    : /g\+\+/iu.test(text)
      ? "g++"
      : "gcc";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const err = CLANG_GCC_RE.exec(line);
    if (err?.groups) {
      const sevRaw = (err.groups.severity ?? "error").toLowerCase();
      if (sevRaw === "note") continue;
      const file = err.groups.file ?? "";
      const lang: SupportedLanguageId =
        /\.(?:cc|cpp|cxx|hh|hpp|hxx)$/iu.test(file) ? "cpp" : "c";
      const toolName = lang === "cpp"
        ? tool === "gcc"
          ? "g++"
          : tool === "clang"
            ? "clang++"
            : tool
        : tool === "g++"
          ? "gcc"
          : tool === "clang++"
            ? "clang"
            : tool;
      pushDiag(
        out,
        {
          language: lang,
          tool: toolName,
          severity: sevRaw.startsWith("warning") ? "warning" : "error",
          filePath: file,
          line: parseIntSafe(err.groups.line),
          column: parseIntSafe(err.groups.col),
          code: err.groups.code,
          message: err.groups.message ?? "",
        },
        workspaceRoot,
      );
      continue;
    }

    const gtest = GTEST_FAIL_RE.exec(line);
    if (gtest?.groups) {
      const window = lines.slice(i, i + 10).join("\n");
      const exp = GTEST_EXPECT_RE.exec(window);
      const act = GTEST_ACTUAL_RE.exec(window);
      const file = gtest.groups.file ?? "";
      pushDiag(
        out,
        {
          language: /\.(?:cc|cpp|cxx)$/iu.test(file) ? "cpp" : "c",
          tool: "gtest",
          severity: "failure",
          filePath: file,
          line: parseIntSafe(gtest.groups.line),
          message: "gtest assertion failure",
          ...(exp?.groups?.expected
            ? { expected: exp.groups.expected.trim() }
            : {}),
          ...(act?.groups?.received
            ? { received: act.groups.received.trim() }
            : {}),
        },
        workspaceRoot,
      );
    }

    const ctest = CTEST_FAIL_RE.exec(line);
    if (ctest?.groups?.symbol) {
      pushDiag(
        out,
        {
          language: "cpp",
          tool: "ctest",
          severity: "failure",
          symbol: ctest.groups.symbol,
          message: `CTest failed: ${ctest.groups.symbol}`,
        },
        workspaceRoot,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// C# — dotnet build / xUnit / NUnit
// ---------------------------------------------------------------------------

const DOTNET_RE =
  /^(?<file>[^(\n]+\.cs)\((?<line>\d+),(?<col>\d+)\):\s*(?<severity>error|warning)\s+(?<code>CS\d+)\s*:\s*(?<message>.*?)(?:\s+\[[^\]]+\])?\s*$/u;
const XUNIT_RE =
  /^\s*(?:Failed|Error Message):\s*(?<message>.*)$/u;
const XUNIT_STACK_RE =
  /^\s*at\s+(?<symbol>[\w.]+)(?:\(\))?\s+in\s+(?<file>[^:\n]+\.cs):line\s+(?<line>\d+)/u;

function parseCSharp(
  text: string,
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  let pendingMsg: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const build = DOTNET_RE.exec(line);
    if (build?.groups) {
      pushDiag(
        out,
        {
          language: "csharp",
          tool: "dotnet",
          severity: build.groups.severity === "warning" ? "warning" : "error",
          filePath: build.groups.file,
          line: parseIntSafe(build.groups.line),
          column: parseIntSafe(build.groups.col),
          code: build.groups.code,
          message: (build.groups.message ?? "").trim(),
        },
        workspaceRoot,
      );
      continue;
    }

    const failed = XUNIT_RE.exec(line);
    if (failed?.groups?.message) {
      pendingMsg = failed.groups.message.trim();
      if (!pendingMsg || pendingMsg.length === 0) {
        // "Error Message:" header alone — take next non-empty line
        for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
          const next = lines[j]!.trim();
          if (next && !/^(?:Stack Trace|Expected|Actual):/u.test(next)) {
            pendingMsg = next;
            break;
          }
        }
      }
      continue;
    }

    const stack = XUNIT_STACK_RE.exec(line);
    if (stack?.groups) {
      const window = lines.slice(Math.max(0, i - 12), i + 1).join("\n");
      const expected =
        /^\s*Expected:\s*(?<v>.+)\s*$/mu.exec(window)?.groups?.v?.trim();
      const received =
        /^\s*Actual:\s*(?<v>.+)\s*$/mu.exec(window)?.groups?.v?.trim();
      const tool = /NUnit|nunit/u.test(text)
        ? "nunit"
        : /xUnit|Xunit|\[Fact\]|Failed\s+\S+\s+\[/u.test(text)
          ? "xunit"
          : "xunit";
      pushDiag(
        out,
        {
          language: "csharp",
          tool,
          severity: "failure",
          filePath: stack.groups.file,
          line: parseIntSafe(stack.groups.line),
          symbol: stack.groups.symbol,
          message: pendingMsg || "test failure",
          ...(expected ? { expected } : {}),
          ...(received ? { received } : {}),
        },
        workspaceRoot,
      );
      pendingMsg = undefined;
    }
  }
}

// ---------------------------------------------------------------------------
// PHP — php -l / PHPUnit / PHPStan
// ---------------------------------------------------------------------------

const PHP_LINT_RE =
  /^(?:PHP\s+)?Parse error:\s*(?<message>.+?)\s+in\s+(?<file>.+?\.php)\s+on\s+line\s+(?<line>\d+)/u;
const PHP_LINT_ALT_RE =
  /^(?:Errors parsing|PHP Fatal error:).*?\s+in\s+(?<file>.+?\.php)\s+on\s+line\s+(?<line>\d+)/u;
const PHPSTAN_RE =
  /^(?<file>[^:\n]+\.php):(?<line>\d+):\s*(?<message>.*)$/u;
const PHPUNIT_LOC_RE =
  /^(?<file>[^:\n]+\.php):(?<line>\d+)$/u;

function parsePhp(
  text: string,
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  let pendingPhpunitMsg: string | undefined;
  const isPhpstan = /phpstan|PHPStan/u.test(text);
  const isPhpunit = /PHPUnit|OK \(\d+ test|FAILURES!/u.test(text);

  for (const line of lines) {
    const lint = PHP_LINT_RE.exec(line) ?? PHP_LINT_ALT_RE.exec(line);
    if (lint?.groups) {
      pushDiag(
        out,
        {
          language: "php",
          tool: "php -l",
          severity: "error",
          filePath: lint.groups.file,
          line: parseIntSafe(lint.groups.line),
          message: lint.groups.message ?? line.trim(),
        },
        workspaceRoot,
      );
      continue;
    }

    if (isPhpstan) {
      const stan = PHPSTAN_RE.exec(line);
      if (stan?.groups && !/^\s*$/u.test(stan.groups.message ?? "")) {
        pushDiag(
          out,
          {
            language: "php",
            tool: "phpstan",
            severity: "error",
            filePath: stan.groups.file,
            line: parseIntSafe(stan.groups.line),
            message: stan.groups.message ?? "",
          },
          workspaceRoot,
        );
        continue;
      }
    }

    if (isPhpunit) {
      const fail = /^\d+\)\s+(?<message>.+)$/u.exec(line);
      if (fail?.groups?.message) {
        pendingPhpunitMsg = fail.groups.message.trim();
        continue;
      }
      const loc = PHPUNIT_LOC_RE.exec(line.trim());
      if (loc?.groups && pendingPhpunitMsg) {
        const diff = extractAssertionDiff(text);
        pushDiag(
          out,
          {
            language: "php",
            tool: "phpunit",
            severity: "failure",
            filePath: loc.groups.file,
            line: parseIntSafe(loc.groups.line),
            message: pendingPhpunitMsg,
            ...diff,
          },
          workspaceRoot,
        );
        pendingPhpunitMsg = undefined;
      }
    }
  }

  // Failed asserting that … (PHPUnit) without clean loc
  if (isPhpunit && !out.some((d) => d.tool === "phpunit")) {
    const assert = /Failed asserting that (?<message>.+)/u.exec(text);
    const loc =
      /(?<file>[^\s:]+\.php):(?<line>\d+)/u.exec(text);
    if (assert) {
      pushDiag(
        out,
        {
          language: "php",
          tool: "phpunit",
          severity: "failure",
          filePath: loc?.groups?.file,
          line: parseIntSafe(loc?.groups?.line),
          message: `Failed asserting that ${assert.groups?.message ?? ""}`.trim(),
          ...extractAssertionDiff(text),
        },
        workspaceRoot,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Swift — swiftc / swift build / XCTest
// ---------------------------------------------------------------------------

const SWIFT_ERR_RE =
  /^(?<file>[^:\n]+\.swift):(?<line>\d+):(?<col>\d+):\s*(?<severity>error|warning):\s*(?<message>.*)$/u;
const XCTEST_RE =
  /^(?<file>[^:\n]+\.swift):(?<line>\d+):\s*error:\s*(?<symbol>\S+)\s*:\s*(?<message>.*)$/u;
const XCTEST_FAIL_RE =
  /^(?:Test Case|\/.+)\s+'(?<symbol>[^']+)'\s+failed/u;

function parseSwift(
  text: string,
  lines: string[],
  workspaceRoot: string | undefined,
  out: StructuredDiagnostic[],
): void {
  for (const line of lines) {
    const xct = XCTEST_RE.exec(line);
    if (xct?.groups && /XCTAssert|failed|XCTest/iu.test(line + text)) {
      // Prefer XCTest-shaped messages
      if (/XCTAssert|failed/iu.test(xct.groups.message ?? "") || /failed/iu.test(line)) {
        pushDiag(
          out,
          {
            language: "swift",
            tool: "xctest",
            severity: "failure",
            filePath: xct.groups.file,
            line: parseIntSafe(xct.groups.line),
            symbol: xct.groups.symbol,
            message: xct.groups.message ?? line.trim(),
            ...extractAssertionDiff(text),
          },
          workspaceRoot,
        );
        continue;
      }
    }

    const err = SWIFT_ERR_RE.exec(line);
    if (err?.groups) {
      const isTest =
        /XCTAssert|test/iu.test(err.groups.message ?? "") ||
        /Tests\//u.test(err.groups.file ?? "");
      pushDiag(
        out,
        {
          language: "swift",
          tool: isTest ? "xctest" : "swiftc",
          severity:
            isTest
              ? "failure"
              : err.groups.severity === "warning"
                ? "warning"
                : "error",
          filePath: err.groups.file,
          line: parseIntSafe(err.groups.line),
          column: parseIntSafe(err.groups.col),
          message: err.groups.message ?? "",
          ...(isTest ? extractAssertionDiff(text) : {}),
        },
        workspaceRoot,
      );
    }

    const caseFail = XCTEST_FAIL_RE.exec(line);
    if (caseFail?.groups?.symbol && !out.some((d) => d.tool === "xctest")) {
      pushDiag(
        out,
        {
          language: "swift",
          tool: "xctest",
          severity: "failure",
          symbol: caseFail.groups.symbol,
          message: line.trim(),
        },
        workspaceRoot,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Fingerprint routing helpers
// ---------------------------------------------------------------------------

function looksLike(
  text: string,
  kind:
    | "tsc"
    | "vitest"
    | "python"
    | "go"
    | "rust"
    | "java"
    | "candcpp"
    | "csharp"
    | "php"
    | "swift",
): boolean {
  switch (kind) {
    case "tsc":
      return /\berror TS\d+\b|\bwarning TS\d+\b/u.test(text);
    case "vitest":
      return (
        /FAIL\s+\S+\.(?:test|spec)\./u.test(text) ||
        /❯\s+\S+\.(?:[jt]sx?)/u.test(text) ||
        /AssertionError:/u.test(text) ||
        /●\s+/u.test(text) ||
        /# Subtest:/u.test(text) ||
        /not ok \d+/u.test(text) ||
        /Expected:\s*\n\s*Received:/u.test(text)
      );
    case "python":
      return (
        /\.py:\d+/u.test(text) ||
        /File "[^"]+\.py"/u.test(text) ||
        /\bmypy\b|pyright|pytest|Traceback \(most recent call last\)/u.test(text)
      );
    case "go":
      return /\.go:\d+/u.test(text) || /--- FAIL:|FAIL\t/u.test(text);
    case "rust":
      return (
        /error\[E\d+\]|-->\s+\S+\.rs:\d+:\d+/u.test(text) ||
        /test\s+\S+\s+\.\.\.\s+FAILED/u.test(text) ||
        /panicked at \S+\.rs:/u.test(text)
      );
    case "java":
      return (
        /\.java:\d+:\s*(?:error|warning):/u.test(text) ||
        /<<< (?:FAILURE|ERROR)!/u.test(text) ||
        /\bat\s+[\w.$]+\([^)]+\.java:\d+\)/u.test(text)
      );
    case "candcpp":
      return (
        /\.(?:c|cc|cpp|cxx|h|hh|hpp):[\d:]+:\s*(?:error|warning|fatal error):/u.test(
          text,
        ) ||
        /:\d+:\s*Failure/u.test(text) ||
        /Test\s+#\d+:/u.test(text)
      );
    case "csharp":
      return (
        /\.cs\(\d+,\d+\):\s*(?:error|warning)\s+CS\d+/u.test(text) ||
        /\.cs:line\s+\d+/u.test(text)
      );
    case "php":
      return (
        /\.php(?:\s+on\s+line\s+|:\d+)/u.test(text) ||
        /PHP Parse error|PHPUnit|PHPStan|Failed asserting that/u.test(text)
      );
    case "swift":
      return /\.swift:\d+:\d+:\s*(?:error|warning):/u.test(text) || /XCTAssert/u.test(text);
    default:
      return false;
  }
}

function hintPrefers(
  hint: SupportedLanguageId | undefined,
  family: string,
): boolean {
  if (!hint) return true;
  switch (family) {
    case "tsc":
    case "vitest":
      return hint === "typescript" || hint === "javascript";
    case "python":
      return hint === "python";
    case "go":
      return hint === "go";
    case "rust":
      return hint === "rust";
    case "java":
      return hint === "java";
    case "candcpp":
      return hint === "c" || hint === "cpp";
    case "csharp":
      return hint === "csharp";
    case "php":
      return hint === "php";
    case "swift":
      return hint === "swift";
    default:
      return true;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse compiler / typechecker / test command output into structured
 * diagnostics across the 10 X8-D languages.
 */
export function parseVerificationDiagnostics(
  output: string,
  options: ParseVerificationDiagnosticsOptions = {},
): StructuredDiagnostic[] {
  const max = Math.max(1, options.maxDiagnostics ?? DEFAULT_MAX_DIAGNOSTICS);
  const workspaceRoot = options.workspaceRoot;
  const hint = coerceLanguageHint(options.languageHint);
  const cleaned = stripAnsi(output ?? "");
  if (!cleaned.trim()) return [];

  const lines = cleaned.split(/\r?\n/u).map((l) => l.trimEnd());
  const collected: StructuredDiagnostic[] = [];

  /** Run a family when fingerprint matches, or when language hint prefers it. */
  const shouldRun = (family: Parameters<typeof looksLike>[1]): boolean => {
    if (looksLike(cleaned, family)) return true;
    return Boolean(hint && hintPrefers(hint, family));
  };

  // Fixed order for determinism
  if (shouldRun("tsc") && (looksLike(cleaned, "tsc") || hintPrefers(hint, "tsc"))) {
    parseTscJs(lines, workspaceRoot, collected);
  }
  if (looksLike(cleaned, "vitest")) {
    parseVitestJestNode(cleaned, lines, workspaceRoot, collected);
  }
  if (shouldRun("python")) {
    parsePython(cleaned, lines, workspaceRoot, collected);
  }
  if (shouldRun("go")) {
    parseGo(lines, workspaceRoot, collected);
  }
  if (shouldRun("rust")) {
    parseRust(lines, workspaceRoot, collected);
  }
  if (shouldRun("java")) {
    parseJava(cleaned, lines, workspaceRoot, collected);
  }
  if (shouldRun("candcpp")) {
    parseCandCpp(cleaned, lines, workspaceRoot, collected);
  }
  if (shouldRun("csharp")) {
    parseCSharp(cleaned, lines, workspaceRoot, collected);
  }
  if (shouldRun("php")) {
    parsePhp(cleaned, lines, workspaceRoot, collected);
  }
  if (shouldRun("swift")) {
    parseSwift(cleaned, lines, workspaceRoot, collected);
  }

  let diagnostics = dedupeDiagnostics(collected);

  // Soft-rank by language hint: matching language first
  if (hint) {
    diagnostics = [
      ...diagnostics.filter((d) => d.language === hint),
      ...diagnostics.filter((d) => d.language !== hint),
    ];
  }

  // Prefer errors/failures before warnings when capping
  diagnostics.sort((a, b) => {
    const rank = (s: DiagnosticSeverity): number =>
      s === "failure" ? 0 : s === "error" ? 1 : 2;
    const rd = rank(a.severity) - rank(b.severity);
    if (rd !== 0) return rd;
    return 0; // stable for equal severity (dedupe preserved insertion order via sort stability)
  });

  return diagnostics.slice(0, max);
}

/**
 * Compact, deduplicated summary for agent context windows.
 * Caps lines and collapses duplicate locations.
 */
export function formatDiagnosticsSummary(
  diagnostics: readonly StructuredDiagnostic[],
  options: { maxLines?: number } = {},
): DiagnosticsSummary {
  const maxLines = Math.max(1, options.maxLines ?? SUMMARY_MAX_LINES);
  const unique = dedupeDiagnostics([...diagnostics]);
  let errorCount = 0;
  let warningCount = 0;
  let failureCount = 0;
  for (const d of unique) {
    if (d.severity === "error") errorCount += 1;
    else if (d.severity === "warning") warningCount += 1;
    else failureCount += 1;
  }

  const shown = unique.slice(0, maxLines);
  const lines = shown.map((d) => {
    const loc = d.filePath
      ? `${d.filePath}${d.line != null ? `:${d.line}` : ""}${d.column != null ? `:${d.column}` : ""}`
      : "<no-file>";
    const code = d.code ? ` ${d.code}` : "";
    const tool = d.tool ? `[${d.tool}]` : "";
    const assert =
      d.expected != null || d.received != null
        ? ` (expected=${JSON.stringify(d.expected ?? "?")}, received=${JSON.stringify(d.received ?? "?")})`
        : "";
    return `${d.severity}${code} ${tool} ${loc} — ${d.message}${assert}`;
  });

  const truncated = unique.length > shown.length;
  if (truncated) {
    lines.push(
      `… ${unique.length - shown.length} more diagnostic(s) omitted`,
    );
  }

  const header = `diagnostics: ${unique.length} total (${failureCount} failure(s), ${errorCount} error(s), ${warningCount} warning(s))`;
  return {
    total: unique.length,
    shown: shown.length,
    truncated,
    errorCount,
    warningCount,
    failureCount,
    text: [header, ...lines].join("\n"),
    diagnostics: shown,
  };
}
