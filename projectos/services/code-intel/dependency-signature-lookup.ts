/**
 * Milestone X10-B #2 — On-Demand Dependency Type / Signature Lookup.
 *
 * Fast, bounded, read-only local lookup of exported signatures from
 * node_modules `.d.ts`, Python `.pyi` / site-packages stubs, and optional
 * `go doc` — never dumps huge files; results are char/token capped.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { join, relative } from "node:path";

export interface DependencySignatureLookupOptions {
  workspaceRoot: string;
  /** Package name, module path, or symbol name to resolve. */
  query: string;
  /** Optional diagnostic text used to refine package/symbol extraction. */
  diagnosticMessage?: string;
  /** Soft character budget for returned snippets (default 1800). */
  maxChars?: number;
  /** Soft token budget (whitespace split, default 320). */
  maxTokens?: number;
  /** Timeout for `go doc` in ms (default 1500). */
  goDocTimeoutMs?: number;
  /** Injected runner for tests (`go doc`). */
  runGoDoc?: (
    args: string[],
    cwd: string,
    timeoutMs: number,
  ) => { ok: boolean; stdout: string; stderr: string };
}

export type SignatureLookupSourceKind =
  | "typescript-dts"
  | "package-json"
  | "python-stub"
  | "go-doc"
  | "diagnostic-parse";

export interface SignatureSnippet {
  sourceKind: SignatureLookupSourceKind;
  /** Repo- or package-relative path when available. */
  path?: string;
  /** Matched symbol / export name when known. */
  symbol?: string;
  /** Package / module qualifier when known. */
  packageName?: string;
  text: string;
  approxTokens: number;
}

export interface DependencySignatureLookupResult {
  query: string;
  packageName?: string;
  symbolName?: string;
  snippets: SignatureSnippet[];
  truncated: boolean;
  usedChars: number;
  usedTokens: number;
  notes: string[];
}

const DEFAULT_MAX_CHARS = 1800;
const DEFAULT_MAX_TOKENS = 320;
const DEFAULT_GO_TIMEOUT_MS = 1500;
const MAX_DTS_FILE_BYTES = 256_000;
const MAX_FILES_SCANNED = 24;

const CANNOT_FIND_MODULE_RE =
  /Cannot find module ['"]([^'"]+)['"]/u;
const TS_PROPERTY_RE =
  /(?:Property|Module) ['"]?([A-Za-z_][\w$]*)['"]? (?:does not exist|has no exported member)/iu;
const PYTHON_ATTR_RE =
  /AttributeError:\s*(?:module ['"][^'"]+['"] has no attribute ['"]([A-Za-z_]\w*)['"]|['"]?([A-Za-z_]\w*)['"]? object has no attribute ['"]([A-Za-z_]\w*)['"])/u;
const GO_UNDEFINED_RE = /undefined:\s*([A-Za-z_]\w*)/u;
const JS_PACKAGE_RE = /^((?:@[^/]+\/)?[^/]+)/u;

/**
 * Lookup compact exported signatures for a missing / mismatched dependency.
 */
export function lookupDependencySignature(
  options: DependencySignatureLookupOptions,
): DependencySignatureLookupResult {
  const maxChars = Math.max(200, options.maxChars ?? DEFAULT_MAX_CHARS);
  const maxTokens = Math.max(40, options.maxTokens ?? DEFAULT_MAX_TOKENS);
  const root = options.workspaceRoot;
  const parsed = parseQuery(options.query, options.diagnosticMessage);

  const snippets: SignatureSnippet[] = [];
  const notes: string[] = [];
  let usedChars = 0;
  let usedTokens = 0;
  let truncated = false;

  const push = (snippet: SignatureSnippet): boolean => {
    const text = snippet.text.trim();
    if (!text) return true;
    const approxTokens = estimateTokens(text);
    const nextChars = usedChars + text.length + (snippets.length > 0 ? 2 : 0);
    const nextTokens = usedTokens + approxTokens;
    if (snippets.length > 0 && (nextChars > maxChars || nextTokens > maxTokens)) {
      truncated = true;
      return false;
    }
    // Still accept a single oversized first snippet, but clip it.
    let finalText = text;
    if (snippets.length === 0 && (text.length > maxChars || approxTokens > maxTokens)) {
      finalText = clipToBudget(text, maxChars, maxTokens);
      truncated = true;
    }
    snippets.push({
      ...snippet,
      text: finalText,
      approxTokens: estimateTokens(finalText),
    });
    usedChars += finalText.length + (snippets.length > 1 ? 2 : 0);
    usedTokens += estimateTokens(finalText);
    return !truncated;
  };

  if (parsed.packageName || looksLikeNpmPackage(parsed.query)) {
    const pkg = parsed.packageName ?? parsed.query;
    const fromNode = lookupNodePackage(root, pkg, parsed.symbolName, maxChars);
    for (const note of fromNode.notes) notes.push(note);
    for (const snippet of fromNode.snippets) {
      if (!push(snippet)) break;
    }
  }

  if (!truncated) {
    const fromPy = lookupPythonStubs(root, parsed, maxChars);
    for (const note of fromPy.notes) notes.push(note);
    for (const snippet of fromPy.snippets) {
      if (!push(snippet)) break;
    }
  }

  if (!truncated && (parsed.languageHint === "go" || looksLikeGoQuery(parsed))) {
    const fromGo = lookupGoDoc(root, parsed, options);
    for (const note of fromGo.notes) notes.push(note);
    for (const snippet of fromGo.snippets) {
      if (!push(snippet)) break;
    }
  }

  if (snippets.length === 0) {
    notes.push("no-local-signatures-found");
  }

  return {
    query: options.query,
    ...(parsed.packageName ? { packageName: parsed.packageName } : {}),
    ...(parsed.symbolName ? { symbolName: parsed.symbolName } : {}),
    snippets,
    truncated,
    usedChars,
    usedTokens,
    notes,
  };
}

export function parseDiagnosticQuery(
  query: string,
  diagnosticMessage?: string,
): { packageName?: string; symbolName?: string; languageHint?: string } {
  return parseQuery(query, diagnosticMessage);
}

export function estimateSignatureTokens(text: string): number {
  return estimateTokens(text);
}

interface ParsedQuery {
  query: string;
  packageName?: string;
  symbolName?: string;
  languageHint?: "typescript" | "python" | "go";
}

function parseQuery(query: string, diagnosticMessage?: string): ParsedQuery {
  const raw = query.trim();
  const message = diagnosticMessage?.trim() ?? "";
  let packageName: string | undefined;
  let symbolName: string | undefined;
  let languageHint: ParsedQuery["languageHint"];

  const moduleHit = message.match(CANNOT_FIND_MODULE_RE);
  if (moduleHit?.[1]) {
    packageName = stripSubpath(moduleHit[1]);
    languageHint = "typescript";
  }

  const propHit = message.match(TS_PROPERTY_RE);
  if (propHit?.[1]) {
    symbolName = propHit[1];
    languageHint = languageHint ?? "typescript";
  }

  const pyHit = message.match(PYTHON_ATTR_RE);
  if (pyHit) {
    symbolName = pyHit[1] ?? pyHit[3] ?? pyHit[2];
    languageHint = "python";
  }

  const goHit = message.match(GO_UNDEFINED_RE);
  if (goHit?.[1]) {
    symbolName = goHit[1];
    languageHint = "go";
  }

  if (!packageName && looksLikeNpmPackage(raw)) {
    packageName = stripSubpath(raw);
  }
  if (!symbolName && /^[A-Za-z_][\w$]*$/u.test(raw) && !raw.includes("/")) {
    symbolName = raw;
  }
  // query like "lodash.get" or "fmt.Sprintf"
  const dotted = raw.match(/^([A-Za-z@][\w./-]*)\.([A-Za-z_]\w*)$/u);
  if (dotted) {
    packageName = packageName ?? stripSubpath(dotted[1]!);
    symbolName = symbolName ?? dotted[2];
  }

  return {
    query: raw,
    ...(packageName ? { packageName } : {}),
    ...(symbolName ? { symbolName } : {}),
    ...(languageHint ? { languageHint } : {}),
  };
}

function stripSubpath(spec: string): string {
  const cleaned = spec.replace(/^node:/u, "");
  if (cleaned.startsWith("@")) {
    const parts = cleaned.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : cleaned;
  }
  const match = cleaned.match(JS_PACKAGE_RE);
  return match?.[1] ?? cleaned;
}

function looksLikeNpmPackage(value: string): boolean {
  if (!value) return false;
  if (value.startsWith("@")) return value.includes("/");
  if (value.includes("\\")) return false;
  if (/^[A-Za-z_][\w-]*$/u.test(value)) return true;
  return /^[A-Za-z0-9@][\w./-]*$/u.test(value) && !value.endsWith(".py");
}

function looksLikeGoQuery(parsed: ParsedQuery): boolean {
  if (parsed.languageHint === "go") return true;
  const q = parsed.query;
  return q.includes("/") && !q.startsWith("@") && !q.includes(".");
}

function lookupNodePackage(
  root: string,
  packageName: string,
  symbolName: string | undefined,
  maxChars: number,
): { snippets: SignatureSnippet[]; notes: string[] } {
  const snippets: SignatureSnippet[] = [];
  const notes: string[] = [];
  const pkgRoot = join(root, "node_modules", packageName);
  if (!existsSync(pkgRoot)) {
    notes.push(`node_modules-miss:${packageName}`);
    return { snippets, notes };
  }

  const pkgJsonPath = join(pkgRoot, "package.json");
  let typesEntry: string | undefined;
  if (existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
        types?: string;
        typings?: string;
        exports?: unknown;
        name?: string;
      };
      typesEntry = pickTypesEntry(pkg);
      const exportHint = summarizePackageExports(pkg.exports);
      if (exportHint) {
        snippets.push({
          sourceKind: "package-json",
          path: relativize(root, pkgJsonPath),
          packageName,
          text: exportHint,
          approxTokens: estimateTokens(exportHint),
        });
      }
    } catch {
      notes.push("package-json-parse-error");
    }
  }

  const dtsFiles = collectDtsFiles(pkgRoot, typesEntry, MAX_FILES_SCANNED);
  if (dtsFiles.length === 0) {
    notes.push("no-dts-files");
    return { snippets, notes };
  }

  for (const dtsPath of dtsFiles) {
    const extracted = extractDtsSignatures(dtsPath, symbolName, maxChars);
    if (!extracted) continue;
    snippets.push({
      sourceKind: "typescript-dts",
      path: relativize(root, dtsPath),
      packageName,
      ...(symbolName ? { symbol: symbolName } : {}),
      text: extracted,
      approxTokens: estimateTokens(extracted),
    });
    if (symbolName && extracted.includes(symbolName)) break;
    if (snippets.length >= 4) break;
  }

  return { snippets, notes };
}

function pickTypesEntry(pkg: {
  types?: string;
  typings?: string;
  exports?: unknown;
}): string | undefined {
  if (typeof pkg.types === "string" && pkg.types.trim()) return pkg.types.trim();
  if (typeof pkg.typings === "string" && pkg.typings.trim()) {
    return pkg.typings.trim();
  }
  if (pkg.exports && typeof pkg.exports === "object" && pkg.exports !== null) {
    const rootExport = (pkg.exports as Record<string, unknown>)["."];
    if (typeof rootExport === "string" && rootExport.endsWith(".d.ts")) {
      return rootExport;
    }
    if (rootExport && typeof rootExport === "object") {
      const typed = rootExport as Record<string, unknown>;
      for (const key of ["types", "typings", "import", "require", "default"]) {
        const value = typed[key];
        if (typeof value === "string" && value.includes(".d.ts")) return value;
        if (value && typeof value === "object") {
          const nested = value as Record<string, unknown>;
          if (typeof nested.types === "string") return nested.types;
        }
      }
    }
  }
  return undefined;
}

function summarizePackageExports(exportsField: unknown): string | undefined {
  if (!exportsField) return undefined;
  if (typeof exportsField === "string") {
    return `exports: ${exportsField}`;
  }
  if (typeof exportsField !== "object") return undefined;
  const keys = Object.keys(exportsField as Record<string, unknown>).slice(0, 12);
  if (keys.length === 0) return undefined;
  return `exports keys: ${keys.join(", ")}`;
}

function collectDtsFiles(
  pkgRoot: string,
  typesEntry: string | undefined,
  limit: number,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (abs: string): void => {
    if (out.length >= limit) return;
    if (!abs.endsWith(".d.ts")) return;
    if (seen.has(abs)) return;
    if (!existsSync(abs)) return;
    try {
      if (!statSync(abs).isFile()) return;
      if (statSync(abs).size > MAX_DTS_FILE_BYTES) return;
    } catch {
      return;
    }
    seen.add(abs);
    out.push(abs);
  };

  if (typesEntry) {
    add(join(pkgRoot, typesEntry));
    // Sometimes typesEntry is .ts → try sibling .d.ts
    if (typesEntry.endsWith(".ts") && !typesEntry.endsWith(".d.ts")) {
      add(join(pkgRoot, typesEntry.replace(/\.tsx?$/u, ".d.ts")));
    }
  }
  add(join(pkgRoot, "index.d.ts"));
  add(join(pkgRoot, "types", "index.d.ts"));
  add(join(pkgRoot, "dist", "index.d.ts"));

  // Shallow walk for additional .d.ts (depth-limited).
  const walk = (dir: string, depth: number): void => {
    if (out.length >= limit || depth > 2) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) break;
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs, depth + 1);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".d.ts")) add(abs);
    }
  };
  walk(pkgRoot, 0);
  return out;
}

/**
 * Extract matching export / declare signatures from a `.d.ts` file.
 * Token-bounded: returns at most a handful of declaration lines.
 */
export function extractDtsSignatures(
  absPath: string,
  symbolName: string | undefined,
  maxChars: number,
): string | null {
  let source: string;
  try {
    const st = statSync(absPath);
    if (!st.isFile() || st.size > MAX_DTS_FILE_BYTES) return null;
    source = readFileSync(absPath, "utf8");
  } catch {
    return null;
  }

  const lines = source.split(/\r?\n/u);
  const blocks: string[] = [];

  const declRe =
    /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?(?:function|class|interface|type|const|enum|namespace|module)\s+/u;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*")) continue;

    const isDecl =
      declRe.test(trimmed) ||
      /^export\s*\{/u.test(trimmed) ||
      /^export\s+\*/u.test(trimmed);

    if (!isDecl) continue;

    if (symbolName) {
      const nameHit = new RegExp(
        `\\b${escapeRegExp(symbolName)}\\b`,
        "u",
      ).test(trimmed);
      if (!nameHit) continue;
    }

    const block = captureDeclarationBlock(lines, i, 24);
    if (block) blocks.push(block);
    if (symbolName) break;
    if (blocks.length >= 6) break;
  }

  if (blocks.length === 0 && symbolName) {
    // Fallback: any line mentioning the symbol (still capped).
    for (const line of lines) {
      if (line.includes(symbolName) && /export|declare|function|interface|type|class/u.test(line)) {
        blocks.push(line.trim());
        if (blocks.length >= 4) break;
      }
    }
  }

  if (blocks.length === 0) {
    // No symbol filter: take a tiny header of exports.
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^export\s+/u.test(trimmed)) {
        blocks.push(trimmed);
        if (blocks.join("\n").length > Math.min(400, maxChars)) break;
        if (blocks.length >= 8) break;
      }
    }
  }

  if (blocks.length === 0) return null;
  return clipToBudget(blocks.join("\n\n"), maxChars, DEFAULT_MAX_TOKENS);
}

function captureDeclarationBlock(
  lines: string[],
  start: number,
  maxLines: number,
): string | null {
  const first = (lines[start] ?? "").trimEnd();
  if (!first) return null;
  const out: string[] = [first];
  let brace = countDelta(first, "{", "}");
  let paren = countDelta(first, "(", ")");
  // Single-line decl.
  if (
    /;\s*$/u.test(first) &&
    brace <= 0 &&
    paren <= 0 &&
    !first.includes("{")
  ) {
    return first.trim();
  }
  for (let i = start + 1; i < lines.length && out.length < maxLines; i += 1) {
    const line = lines[i] ?? "";
    out.push(line.trimEnd());
    brace += countDelta(line, "{", "}");
    paren += countDelta(line, "(", ")");
    if (brace <= 0 && paren <= 0 && /[;}]\s*$/u.test(line.trim())) break;
    if (brace <= 0 && paren <= 0 && out.length > 1 && !line.trim()) break;
  }
  return out.join("\n").trim();
}

function lookupPythonStubs(
  root: string,
  parsed: ParsedQuery,
  maxChars: number,
): { snippets: SignatureSnippet[]; notes: string[] } {
  const snippets: SignatureSnippet[] = [];
  const notes: string[] = [];
  const needle = parsed.packageName ?? parsed.query;
  const symbol = parsed.symbolName;
  const candidates: string[] = [];

  const pushWalk = (dir: string, depth: number): void => {
    if (candidates.length >= MAX_FILES_SCANNED || depth > 3) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (candidates.length >= MAX_FILES_SCANNED) break;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (
          entry.name === "site-packages" ||
          entry.name === "typings" ||
          entry.name === needle ||
          entry.name.replace(/-/gu, "_") === needle.replace(/-/gu, "_")
        ) {
          pushWalk(abs, depth + 1);
        } else if (depth < 2) {
          pushWalk(abs, depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith(".pyi") && entry.name !== "py.typed") continue;
      if (
        entry.name.includes(needle.replace(/-/gu, "_")) ||
        dir.includes(needle.replace(/-/gu, "_")) ||
        symbol
      ) {
        candidates.push(abs);
      }
    }
  };

  for (const start of [
    join(root, "typings"),
    join(root, "stubs"),
    join(root, ".venv", "lib"),
    join(root, "venv", "lib"),
    join(root, "site-packages"),
  ]) {
    if (existsSync(start)) pushWalk(start, 0);
  }

  // Also accept repo-local foo.pyi next to packages.
  const localPyi = join(root, `${needle.replace(/-/gu, "_")}.pyi`);
  if (existsSync(localPyi)) candidates.unshift(localPyi);

  if (candidates.length === 0) {
    if (parsed.languageHint === "python") notes.push("python-stub-miss");
    return { snippets, notes };
  }

  for (const abs of candidates.slice(0, 8)) {
    let source: string;
    try {
      if (statSync(abs).size > MAX_DTS_FILE_BYTES) continue;
      source = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const lines = source.split(/\r?\n/u);
    const blocks: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (symbol) {
        if (
          new RegExp(
            `^(?:def|class|async def)\\s+${escapeRegExp(symbol)}\\b|^${escapeRegExp(symbol)}\\s*:`,
            "u",
          ).test(trimmed)
        ) {
          blocks.push(trimmed);
        }
      } else if (/^(?:def|class|async def)\s+/u.test(trimmed)) {
        blocks.push(trimmed);
        if (blocks.length >= 8) break;
      }
    }
    if (blocks.length === 0) continue;
    const text = clipToBudget(blocks.join("\n"), maxChars, DEFAULT_MAX_TOKENS);
    snippets.push({
      sourceKind: "python-stub",
      path: relativize(root, abs),
      ...(symbol ? { symbol } : {}),
      ...(parsed.packageName ? { packageName: parsed.packageName } : {}),
      text,
      approxTokens: estimateTokens(text),
    });
    if (symbol) break;
  }

  return { snippets, notes };
}

function lookupGoDoc(
  root: string,
  parsed: ParsedQuery,
  options: DependencySignatureLookupOptions,
): { snippets: SignatureSnippet[]; notes: string[] } {
  const snippets: SignatureSnippet[] = [];
  const notes: string[] = [];
  const timeoutMs = options.goDocTimeoutMs ?? DEFAULT_GO_TIMEOUT_MS;
  const target =
    parsed.packageName && parsed.symbolName
      ? `${parsed.packageName}.${parsed.symbolName}`
      : parsed.packageName ?? parsed.symbolName ?? parsed.query;

  const runner =
    options.runGoDoc ??
    ((args, cwd, timeout) => {
      try {
        const result = spawnSync("go", ["doc", ...args], {
          cwd,
          encoding: "utf8",
          timeout,
          env: process.env,
        });
        if (result.error && (result.error as NodeJS.ErrnoException).code === "ENOENT") {
          return { ok: false, stdout: "", stderr: "go-not-found" };
        }
        const stdout = result.stdout?.toString?.() ?? String(result.stdout ?? "");
        const stderr = result.stderr?.toString?.() ?? String(result.stderr ?? "");
        return {
          ok: result.status === 0 && Boolean(stdout.trim()),
          stdout,
          stderr,
        };
      } catch {
        return { ok: false, stdout: "", stderr: "go-doc-error" };
      }
    });

  const result = runner([target], root, timeoutMs);
  if (!result.ok) {
    // Retry with package-only when dotted form fails.
    if (parsed.packageName) {
      const retry = runner([parsed.packageName], root, timeoutMs);
      if (retry.ok) {
        const text = clipToBudget(
          retry.stdout.trim(),
          options.maxChars ?? DEFAULT_MAX_CHARS,
          options.maxTokens ?? DEFAULT_MAX_TOKENS,
        );
        snippets.push({
          sourceKind: "go-doc",
          packageName: parsed.packageName,
          ...(parsed.symbolName ? { symbol: parsed.symbolName } : {}),
          text,
          approxTokens: estimateTokens(text),
        });
        return { snippets, notes };
      }
    }
    if (result.stderr.includes("go-not-found") || result.stderr === "go-not-found") {
      notes.push("go-binary-absent");
    } else {
      notes.push("go-doc-miss");
    }
    return { snippets, notes };
  }

  const text = clipToBudget(
    result.stdout.trim(),
    options.maxChars ?? DEFAULT_MAX_CHARS,
    options.maxTokens ?? DEFAULT_MAX_TOKENS,
  );
  snippets.push({
    sourceKind: "go-doc",
    ...(parsed.packageName ? { packageName: parsed.packageName } : {}),
    ...(parsed.symbolName ? { symbol: parsed.symbolName } : {}),
    text,
    approxTokens: estimateTokens(text),
  });
  return { snippets, notes };
}

function clipToBudget(text: string, maxChars: number, maxTokens: number): string {
  const normalized = text.replace(/\s+$/u, "");
  if (normalized.length <= maxChars && estimateTokens(normalized) <= maxTokens) {
    return normalized;
  }
  const byChars = normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd();
  const tokens = byChars.split(/[\s/\\.,;:!?()[\]{}"'`]+/u).filter(Boolean);
  if (tokens.length <= maxTokens) return `${byChars}…`;
  let out = "";
  let count = 0;
  for (const token of tokens) {
    if (count >= maxTokens) break;
    out = out ? `${out} ${token}` : token;
    count += 1;
  }
  return `${out}…`;
}

function estimateTokens(text: string): number {
  const parts = text.trim().split(/[\s/\\.,;:!?()[\]{}"'`]+/u).filter(Boolean);
  return Math.max(0, parts.length);
}

function countDelta(text: string, open: string, close: string): number {
  let n = 0;
  for (const ch of text) {
    if (ch === open) n += 1;
    else if (ch === close) n -= 1;
  }
  return n;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function relativize(root: string, abs: string): string {
  const rel = relative(root, abs).replace(/\\/gu, "/");
  return rel.startsWith("..") ? abs.replace(/\\/gu, "/") : rel;
}
