/**
 * Path C V18 / V27 Track A — Lazy in-process TypeScript Language Service.
 *
 * Initialized only on first `.ts`/`.tsx` edit or `code_intel` call per workspace
 * root (zero startup cost when unused). Discovers the nearest `tsconfig.json`,
 * falls back to strict synthetic compiler options when absent, tracks file
 * versions / disk mtimes for incremental snapshot refresh without recreating
 * the TS program, and supports clean disposal. Never spawns `tsc`.
 *
 * V27 adds true lazy cross-file queries: `goToDefinition`, `findReferences`,
 * `hoverSignature`, and `workspaceSymbols`.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import ts from "typescript";

const DEFAULT_SCRIPT_TARGET = ts.ScriptTarget.ES2022;
const MAX_DIAGNOSTICS = 10;
const MAX_REFERENCES = 40;
const MAX_WORKSPACE_SYMBOLS = 40;
const SNIPPET_MAX_CHARS = 160;

export const TS_DIAGNOSTICS_BLOCK_HEADER = "[TS Diagnostics]";

export interface TsDiagEntry {
  /** Compact `file:line:col TSxxxx: message` line. */
  text: string;
  file: string;
  line: number;
  column: number;
  code: string;
  message: string;
  severity: "error" | "warning" | "suggestion" | "message";
}

export interface TsSymbolHit {
  file: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  name?: string;
  kind?: string;
  snippet?: string;
  isDefinition?: boolean;
}

/** V27: hover / QuickInfo result (type signature + JSDoc). */
export interface TsHoverInfo {
  file: string;
  line: number;
  column: number;
  /** Display string(s) from TS QuickInfo (signature / type). */
  signature: string;
  /** Documentation / JSDoc text when present. */
  documentation?: string;
  /** Kind string from the language service (e.g. `function`, `const`). */
  kind?: string;
  /** Raw displayParts joined (alias of signature when available). */
  displayText?: string;
}

/** V27: workspace / NavigateTo symbol hit. */
export interface TsWorkspaceSymbolHit {
  file: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  name: string;
  kind: string;
  containerName?: string;
  matchKind?: string;
  snippet?: string;
}

export interface TsFindReferencesOptions {
  maxResults?: number;
}

export interface TsWorkspaceSymbolsOptions {
  maxResults?: number;
}

export interface TsLanguageServiceOptions {
  workspaceRoot: string;
  /** Preferred tsconfig (absolute or workspace-relative). */
  tsconfigPath?: string;
  /**
   * When true (default), synthesize a strict LanguageService even without
   * tsconfig so single-file edits still get incremental diagnostics.
   */
  allowSyntheticProject?: boolean;
}

interface Snapshot {
  version: number;
  text: string;
  /** Disk mtime (ms) when the snapshot was last synced from disk, if known. */
  mtimeMs?: number;
}

function clipSnippet(text: string, max = SNIPPET_MAX_CHARS): string {
  const trimmed = text.trimEnd();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1))}…`;
}

function lineSnippetFromSource(
  sourceFile: ts.SourceFile,
  line: number,
): string {
  const lines = sourceFile.getFullText().split(/\r?\n/u);
  return clipSnippet(lines[line - 1] ?? "");
}

function scriptKindForPath(fileName: string): ts.ScriptKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (lower.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return ts.ScriptKind.JS;
  }
  if (lower.endsWith(".json")) return ts.ScriptKind.JSON;
  return ts.ScriptKind.TS;
}

/** True for TypeScript edit/diagnostics targets (not plain JS). */
export function isTsEditPath(path: string): boolean {
  return /\.[cm]?tsx?$/iu.test(path);
}

function isTypeScriptLike(path: string): boolean {
  return /\.[cm]?[jt]sx?$/iu.test(path);
}

function normalizeRel(path: string): string {
  return path.replace(/\\/gu, "/");
}

function positionToOffset(
  sourceFile: ts.SourceFile,
  line: number,
  column: number,
): number {
  const lineIndex = Math.max(0, line - 1);
  const colIndex = Math.max(0, column - 1);
  return sourceFile.getPositionOfLineAndCharacter(lineIndex, colIndex);
}

function offsetToLocation(
  sourceFile: ts.SourceFile,
  start: number,
  length = 0,
): { line: number; column: number; endLine: number; endColumn: number } {
  const startLc = sourceFile.getLineAndCharacterOfPosition(start);
  const endLc =
    length > 0
      ? sourceFile.getLineAndCharacterOfPosition(start + length)
      : startLc;
  return {
    line: startLc.line + 1,
    column: startLc.character + 1,
    endLine: endLc.line + 1,
    endColumn: endLc.character + 1,
  };
}

function mapCategory(
  category: ts.DiagnosticCategory,
): TsDiagEntry["severity"] {
  switch (category) {
    case ts.DiagnosticCategory.Error:
      return "error";
    case ts.DiagnosticCategory.Warning:
      return "warning";
    case ts.DiagnosticCategory.Suggestion:
      return "suggestion";
    default:
      return "message";
  }
}

/**
 * Walk upward from `fromPath` (file or directory) looking for tsconfig.json /
 * tsconfig.build.json, stopping at `workspaceRoot`.
 */
export function findNearestTsconfig(
  workspaceRoot: string,
  fromPath?: string,
  preferred?: string,
): string | undefined {
  const root = resolve(workspaceRoot);
  if (preferred) {
    const candidate = isAbsolute(preferred)
      ? preferred
      : join(root, preferred);
    if (existsSync(candidate)) return candidate;
  }

  let cursor = fromPath
    ? resolve(isAbsolute(fromPath) ? fromPath : join(root, fromPath))
    : root;
  if (existsSync(cursor) && !cursor.endsWith(".json")) {
    try {
      // If fromPath is a file, start from its directory.
      const st = statSync(cursor);
      if (!st.isDirectory()) cursor = dirname(cursor);
    } catch {
      cursor = dirname(cursor);
    }
  }

  for (;;) {
    for (const name of ["tsconfig.json", "tsconfig.build.json"]) {
      const candidate = join(cursor, name);
      if (existsSync(candidate)) return candidate;
    }
    if (cursor === root) break;
    const parent = dirname(cursor);
    if (parent === cursor) break;
    // Do not escape the workspace root.
    const rel = relative(root, parent);
    if (rel.startsWith("..") || isAbsolute(rel)) break;
    cursor = parent;
  }

  for (const name of ["tsconfig.json", "tsconfig.build.json"]) {
    const candidate = join(root, name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function defaultSyntheticOptions(): ts.CompilerOptions {
  return {
    target: DEFAULT_SCRIPT_TARGET,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowJs: true,
    checkJs: false,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noImplicitAny: true,
    strictNullChecks: true,
    esModuleInterop: true,
    skipLibCheck: true,
    noEmit: true,
  };
}

function shouldExcludePath(rel: string): boolean {
  const n = normalizeRel(rel);
  return (
    n.includes("node_modules/") ||
    n.startsWith("node_modules/") ||
    n.includes("/dist/") ||
    n.startsWith("dist/") ||
    n.includes("/build/") ||
    n.startsWith("build/")
  );
}

/**
 * Format compact diagnostic lines for tool output.
 * Shape: `file:line:col TSxxxx: message`
 */
export function formatTsDiagnosticLines(
  entries: readonly TsDiagEntry[],
  max = MAX_DIAGNOSTICS,
): string[] {
  return entries.slice(0, max).map((entry) => entry.text);
}

/** Build the optional `[TS Diagnostics]` block (undefined when empty). */
export function formatTsDiagnosticsBlock(
  entries: readonly TsDiagEntry[],
  max = MAX_DIAGNOSTICS,
): string | undefined {
  const lines = formatTsDiagnosticLines(entries, max);
  if (lines.length === 0) return undefined;
  return `${TS_DIAGNOSTICS_BLOCK_HEADER}\n${lines.join("\n")}`;
}

/** Append diagnostics block to tool content when present. */
export function appendTsDiagnosticsBlock(
  content: string,
  entries: readonly TsDiagEntry[],
): string {
  const block = formatTsDiagnosticsBlock(entries);
  if (!block) return content;
  return `${content.trimEnd()}\n\n${block}`;
}

/**
 * V19: Prepend `[TS Diagnostics]` at line 1 of tool content so it is never
 * buried past a truncated unified-diff window.
 */
export function prependTsDiagnosticsBlock(
  content: string,
  entries: readonly TsDiagEntry[],
): string {
  const block = formatTsDiagnosticsBlock(entries);
  if (!block) return content;
  const body = content.replace(/^\uFEFF?/, "").replace(/^\n+/, "");
  return `${block}\n\n${body}`;
}

const serviceCache = new Map<string, TsLanguageService>();

/** Lazily get (or create) the LanguageService for a workspace root. */
export function getOrCreateTsLanguageService(
  workspaceRoot: string,
  options?: Omit<TsLanguageServiceOptions, "workspaceRoot">,
): TsLanguageService {
  const key = resolve(workspaceRoot);
  const existing = serviceCache.get(key);
  if (existing && !existing.disposed) return existing;
  const created = new TsLanguageService({
    workspaceRoot: key,
    ...(options?.tsconfigPath ? { tsconfigPath: options.tsconfigPath } : {}),
    ...(options?.allowSyntheticProject !== undefined
      ? { allowSyntheticProject: options.allowSyntheticProject }
      : {}),
  });
  serviceCache.set(key, created);
  return created;
}

export function disposeTsLanguageService(workspaceRoot: string): void {
  const key = resolve(workspaceRoot);
  const existing = serviceCache.get(key);
  if (!existing) return;
  existing.dispose();
  serviceCache.delete(key);
}

export function disposeAllTsLanguageServices(): void {
  for (const service of serviceCache.values()) {
    service.dispose();
  }
  serviceCache.clear();
}

/** Test helper — current cache size. */
export function tsLanguageServiceCacheSize(): number {
  return serviceCache.size;
}

/**
 * In-process TypeScript LanguageService host with versioned file snapshots.
 * Graceful no-op when unavailable (invalid config / disposed).
 */
export class TsLanguageService {
  readonly workspaceRoot: string;
  readonly available: boolean;
  readonly tsconfigPath: string | undefined;
  readonly reasonUnavailable: string | undefined;
  readonly synthetic: boolean;

  private readonly snapshots = new Map<string, Snapshot>();
  private readonly fileNames: string[] = [];
  private readonly compilerOptions: ts.CompilerOptions;
  private service: ts.LanguageService | undefined;
  private host: ts.LanguageServiceHost | undefined;
  private _disposed = false;
  private _initialized = false;
  /** Document registry kept across snapshot bumps (never recreate the program). */
  private documentRegistry: ts.DocumentRegistry | undefined;

  get disposed(): boolean {
    return this._disposed;
  }

  get initialized(): boolean {
    return this._initialized;
  }

  constructor(options: TsLanguageServiceOptions) {
    this.workspaceRoot = resolve(options.workspaceRoot);
    const allowSynthetic = options.allowSyntheticProject !== false;
    const tsconfigPath = findNearestTsconfig(
      this.workspaceRoot,
      undefined,
      options.tsconfigPath,
    );
    this.tsconfigPath = tsconfigPath;

    if (!tsconfigPath) {
      if (!allowSynthetic) {
        this.available = false;
        this.synthetic = false;
        this.reasonUnavailable =
          "No tsconfig.json found — TypeScript LanguageService unavailable";
        this.compilerOptions = {};
        return;
      }
      this.available = true;
      this.synthetic = true;
      this.reasonUnavailable = undefined;
      this.compilerOptions = defaultSyntheticOptions();
      return;
    }

    const configFile = ts.readConfigFile(tsconfigPath, (path) =>
      readFileSync(path, "utf8"),
    );
    if (configFile.error) {
      if (!allowSynthetic) {
        this.available = false;
        this.synthetic = false;
        this.reasonUnavailable = ts.flattenDiagnosticMessageText(
          configFile.error.messageText,
          "\n",
        );
        this.compilerOptions = {};
        return;
      }
      // Invalid config → synthetic fallback (still usable for single-file diags).
      this.available = true;
      this.synthetic = true;
      this.reasonUnavailable = undefined;
      this.compilerOptions = defaultSyntheticOptions();
      return;
    }

    const parsed = ts.parseJsonConfigFileContent(
      configFile.config,
      ts.sys,
      dirname(tsconfigPath),
      undefined,
      tsconfigPath,
    );
    this.compilerOptions = {
      ...parsed.options,
      noEmit: true,
      skipLibCheck: parsed.options.skipLibCheck ?? true,
    };
    for (const fileName of parsed.fileNames) {
      if (!isTypeScriptLike(fileName)) continue;
      const rel = this.safeRelative(fileName);
      if (!rel || shouldExcludePath(rel)) continue;
      this.fileNames.push(fileName);
    }
    this.available = true;
    this.synthetic = false;
    this.reasonUnavailable = undefined;
  }

  /** Ensure the LanguageService host exists (lazy). */
  private ensureService(): ts.LanguageService | undefined {
    if (this._disposed || !this.available) return undefined;
    if (this.service) return this.service;

    const snapshots = this.snapshots;
    const fileNames = this.fileNames;
    const workspaceRoot = this.workspaceRoot;
    const compilerOptions = this.compilerOptions;

    const host = {
      getCompilationSettings: () => compilerOptions,
      getScriptFileNames: () => {
        const names = new Set(fileNames);
        for (const opened of snapshots.keys()) names.add(opened);
        return [...names];
      },
      getScriptVersion: (fileName: string) => {
        const snap = snapshots.get(fileName);
        if (snap) return String(snap.version);
        try {
          return String(statSync(fileName).mtimeMs);
        } catch {
          return "0";
        }
      },
      getScriptSnapshot: (fileName: string) => {
        const snap = snapshots.get(fileName);
        if (snap) return ts.ScriptSnapshot.fromString(snap.text);
        if (!existsSync(fileName)) return undefined;
        try {
          return ts.ScriptSnapshot.fromString(readFileSync(fileName, "utf8"));
        } catch {
          return undefined;
        }
      },
      getCurrentDirectory: () => workspaceRoot,
      getDefaultLibFileName: (opts: ts.CompilerOptions) =>
        ts.getDefaultLibFilePath(opts),
      fileExists: (path: string) => ts.sys.fileExists(path),
      readFile: (path: string) => ts.sys.readFile(path),
      readDirectory: (
        path: string,
        extensions?: readonly string[],
        exclude?: readonly string[],
        include?: readonly string[],
        depth?: number,
      ) => ts.sys.readDirectory(path, extensions, exclude, include, depth),
      directoryExists: (path: string) =>
        ts.sys.directoryExists ? ts.sys.directoryExists(path) : true,
      getDirectories: (path: string) =>
        ts.sys.getDirectories ? ts.sys.getDirectories(path) : [],
      realpath: (path: string) =>
        ts.sys.realpath ? ts.sys.realpath(path) : path,
      getNewLine: () => "\n",
      useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    } as ts.LanguageServiceHost;

    this.host = host;
    this.documentRegistry ??= ts.createDocumentRegistry();
    this.service = ts.createLanguageService(host, this.documentRegistry);
    this._initialized = true;
    return this.service;
  }

  resolveAbsolute(filePath: string): string {
    if (isAbsolute(filePath)) return resolve(filePath);
    return resolve(this.workspaceRoot, normalizeRel(filePath));
  }

  toRelative(absolutePath: string): string {
    const rel = this.safeRelative(absolutePath);
    return rel ?? normalizeRel(relative(this.workspaceRoot, absolutePath));
  }

  /**
   * Push an in-memory edit (bumps version for incremental re-check).
   * Does **not** recreate the LanguageService / TS program — versioned
   * snapshots alone drive incremental semantic refresh.
   */
  updateFile(filePath: string, content: string): void {
    if (!this.available || this._disposed) return;
    const absolute = this.resolveAbsolute(filePath);
    const existing = this.snapshots.get(absolute);
    // In-memory edit omits mtimeMs so it supersedes disk until the next invalidate.
    this.snapshots.set(absolute, {
      version: (existing?.version ?? 0) + 1,
      text: content,
    });
    if (!this.fileNames.includes(absolute) && isTypeScriptLike(absolute)) {
      this.fileNames.push(absolute);
    }
  }

  /**
   * Re-read from disk into the snapshot map (version bump).
   * When the on-disk mtime is unchanged and a snapshot already exists, this is
   * a no-op so callers can cheaply poll for external writes.
   */
  invalidateFile(filePath: string): void {
    if (!this.available || this._disposed) return;
    const absolute = this.resolveAbsolute(filePath);
    if (!existsSync(absolute)) {
      this.snapshots.delete(absolute);
      return;
    }
    let mtimeMs: number | undefined;
    try {
      mtimeMs = statSync(absolute).mtimeMs;
    } catch {
      mtimeMs = undefined;
    }
    const existing = this.snapshots.get(absolute);
    if (
      existing &&
      mtimeMs !== undefined &&
      existing.mtimeMs === mtimeMs &&
      existing.mtimeMs !== undefined
    ) {
      return;
    }
    this.snapshots.set(absolute, {
      version: (existing?.version ?? 0) + 1,
      text: readFileSync(absolute, "utf8"),
      ...(mtimeMs !== undefined ? { mtimeMs } : {}),
    });
  }

  openFile(filePath: string): void {
    if (!this.available || this._disposed) return;
    const absolute = this.resolveAbsolute(filePath);
    if (this.snapshots.has(absolute)) {
      // Refresh if disk mtime advanced since the last sync.
      this.refreshSnapshotIfStale(absolute);
      return;
    }
    if (!existsSync(absolute)) return;
    let mtimeMs: number | undefined;
    try {
      mtimeMs = statSync(absolute).mtimeMs;
    } catch {
      mtimeMs = undefined;
    }
    this.snapshots.set(absolute, {
      version: 1,
      text: readFileSync(absolute, "utf8"),
      ...(mtimeMs !== undefined ? { mtimeMs } : {}),
    });
    if (!this.fileNames.includes(absolute) && isTypeScriptLike(absolute)) {
      this.fileNames.push(absolute);
    }
  }

  /**
   * If a snapshot was synced from disk and the file mtime advanced, bump the
   * version and reload text — without disposing the LanguageService.
   */
  private refreshSnapshotIfStale(absolute: string): void {
    const existing = this.snapshots.get(absolute);
    if (!existing || existing.mtimeMs === undefined) return;
    if (!existsSync(absolute)) {
      this.snapshots.delete(absolute);
      return;
    }
    let mtimeMs: number;
    try {
      mtimeMs = statSync(absolute).mtimeMs;
    } catch {
      return;
    }
    if (mtimeMs === existing.mtimeMs) return;
    this.snapshots.set(absolute, {
      version: existing.version + 1,
      text: readFileSync(absolute, "utf8"),
      mtimeMs,
    });
  }

  /**
   * Fast single-file syntactic + semantic diagnostics (max 10 compact lines).
   * Prefer this after edits — milliseconds, no `tsc` spawn.
   */
  getFileDiagnostics(filePath: string): TsDiagEntry[] {
    if (!this.available || this._disposed) return [];
    if (!isTsEditPath(filePath) && !isTypeScriptLike(filePath)) return [];
    const service = this.ensureService();
    if (!service) return [];

    const absolute = this.resolveAbsolute(filePath);
    this.openFile(filePath);
    const rel = this.toRelative(absolute);
    if (shouldExcludePath(rel)) return [];

    const syntactic = service.getSyntacticDiagnostics(absolute);
    const semantic = service.getSemanticDiagnostics(absolute);
    const mapped = [
      ...this.mapDiagnostics(syntactic),
      ...this.mapDiagnostics(semantic),
    ];
    mapped.sort((a, b) => {
      if (a.file !== b.file) return a.file.localeCompare(b.file);
      if (a.line !== b.line) return a.line - b.line;
      return a.column - b.column;
    });
    return mapped.slice(0, MAX_DIAGNOSTICS);
  }

  /**
   * Workspace or single-file diagnostics (`filePath` optional).
   * Bounded and excludes node_modules/dist.
   */
  diagnostics(filePath?: string): TsDiagEntry[] {
    if (!this.available || this._disposed) return [];
    if (filePath) return this.getFileDiagnostics(filePath);

    const service = this.ensureService();
    if (!service || !this.host) return [];

    const out: TsDiagEntry[] = [];
    for (const absolute of this.host.getScriptFileNames()) {
      if (!isTsEditPath(absolute)) continue;
      const rel = this.safeRelative(absolute);
      if (!rel || shouldExcludePath(rel)) continue;
      out.push(...this.getFileDiagnostics(rel));
      if (out.length >= MAX_DIAGNOSTICS) break;
    }
    return out.slice(0, MAX_DIAGNOSTICS);
  }

  /**
   * Go-to-definition. `symbolOrCol` is either a 1-based column number or a
   * symbol name to resolve on `line` (falls back to NavigateTo).
   */
  definition(
    filePath: string,
    line: number,
    symbolOrCol: string | number,
  ): TsSymbolHit | null {
    if (!this.available || this._disposed) return null;
    const service = this.ensureService();
    if (!service) return null;

    const absolute = this.resolveAbsolute(filePath);
    this.openFile(filePath);
    const sourceFile = service.getProgram()?.getSourceFile(absolute);
    if (!sourceFile) {
      if (typeof symbolOrCol === "string") {
        return this.definitionBySymbol(symbolOrCol);
      }
      return null;
    }

    const column =
      typeof symbolOrCol === "number"
        ? symbolOrCol
        : this.columnOfSymbolOnLine(sourceFile, line, symbolOrCol);
    if (column === undefined) {
      if (typeof symbolOrCol === "string") {
        return this.definitionBySymbol(symbolOrCol);
      }
      return null;
    }

    let offset: number;
    try {
      offset = positionToOffset(sourceFile, line, column);
    } catch {
      return null;
    }

    const defs =
      service.getDefinitionAtPosition(absolute, offset) ??
      service.getTypeDefinitionAtPosition(absolute, offset);
    if (!defs || defs.length === 0) {
      if (typeof symbolOrCol === "string") {
        return this.definitionBySymbol(symbolOrCol);
      }
      return null;
    }

    const primary = defs[0]!;
    const defRel = this.safeRelative(primary.fileName);
    if (!defRel || shouldExcludePath(defRel)) return null;

    const defFile =
      service.getProgram()?.getSourceFile(primary.fileName) ??
      (existsSync(primary.fileName)
        ? ts.createSourceFile(
            primary.fileName,
            readFileSync(primary.fileName, "utf8"),
            DEFAULT_SCRIPT_TARGET,
            true,
            scriptKindForPath(primary.fileName),
          )
        : undefined);
    if (!defFile) return null;

    const loc = offsetToLocation(
      defFile,
      primary.textSpan.start,
      primary.textSpan.length,
    );
    return {
      file: defRel,
      line: loc.line,
      column: loc.column,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      name: primary.name,
      kind: primary.kind,
      isDefinition: true,
    };
  }

  /**
   * Find references. Same `symbolOrCol` convention as {@link definition}.
   * Bounded, deduplicated, excludes node_modules/dist.
   */
  references(
    filePath: string,
    line: number,
    symbolOrCol: string | number,
  ): TsSymbolHit[] {
    if (!this.available || this._disposed) return [];
    const service = this.ensureService();
    if (!service) return [];

    const absolute = this.resolveAbsolute(filePath);
    this.openFile(filePath);
    const sourceFile = service.getProgram()?.getSourceFile(absolute);
    if (!sourceFile) return [];

    const column =
      typeof symbolOrCol === "number"
        ? symbolOrCol
        : this.columnOfSymbolOnLine(sourceFile, line, symbolOrCol);
    if (column === undefined) return [];

    let offset: number;
    try {
      offset = positionToOffset(sourceFile, line, column);
    } catch {
      return [];
    }

    const referenced = service.findReferences(absolute, offset);
    if (!referenced) return [];

    const seen = new Set<string>();
    const results: TsSymbolHit[] = [];
    for (const entry of referenced) {
      for (const ref of entry.references) {
        const rel = this.safeRelative(ref.fileName);
        if (!rel || shouldExcludePath(rel)) continue;

        const refFile =
          service.getProgram()?.getSourceFile(ref.fileName) ??
          (existsSync(ref.fileName)
            ? ts.createSourceFile(
                ref.fileName,
                this.readSnapshotOrDisk(ref.fileName),
                DEFAULT_SCRIPT_TARGET,
                true,
                scriptKindForPath(ref.fileName),
              )
            : undefined);
        if (!refFile) continue;

        const loc = offsetToLocation(
          refFile,
          ref.textSpan.start,
          ref.textSpan.length,
        );
        const key = `${rel}:${loc.line}:${loc.column}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const snippet = lineSnippetFromSource(refFile, loc.line);
        results.push({
          file: rel,
          line: loc.line,
          column: loc.column,
          endLine: loc.endLine,
          endColumn: loc.endColumn,
          snippet,
          isDefinition: ref.isDefinition === true,
        });
        if (results.length >= MAX_REFERENCES) return results;
      }
    }
    return results;
  }

  /**
   * V27: Go-to-definition at an exact 1-based (line, column).
   * Returns the primary target with file/line/column + source snippet.
   * Lazy-inits the LanguageService on first call.
   */
  goToDefinition(
    filePath: string,
    line: number,
    column: number,
  ): TsSymbolHit | null {
    if (!this.available || this._disposed) return null;
    if (
      !Number.isFinite(line) ||
      !Number.isFinite(column) ||
      line < 1 ||
      column < 1
    ) {
      return null;
    }
    const hit = this.definition(filePath, Math.floor(line), Math.floor(column));
    if (!hit) return null;
    if (hit.snippet) return hit;

    // Attach a snippet from the definition target when the legacy path
    // omitted one (definition sites historically returned name/kind only).
    const service = this.ensureService();
    if (!service) return hit;
    const absolute = this.resolveAbsolute(hit.file);
    this.openFile(hit.file);
    const sourceFile =
      service.getProgram()?.getSourceFile(absolute) ??
      (existsSync(absolute)
        ? ts.createSourceFile(
            absolute,
            this.readSnapshotOrDisk(absolute),
            DEFAULT_SCRIPT_TARGET,
            true,
            scriptKindForPath(absolute),
          )
        : undefined);
    if (!sourceFile) return hit;
    return {
      ...hit,
      snippet: lineSnippetFromSource(sourceFile, hit.line),
    };
  }

  /**
   * V27: Find all cross-file references at an exact 1-based (line, column).
   * Bounded / deduplicated; excludes node_modules/dist.
   */
  findReferences(
    filePath: string,
    line: number,
    column: number,
    options?: TsFindReferencesOptions,
  ): TsSymbolHit[] {
    if (!this.available || this._disposed) return [];
    if (
      !Number.isFinite(line) ||
      !Number.isFinite(column) ||
      line < 1 ||
      column < 1
    ) {
      return [];
    }
    const maxResults = Math.max(
      1,
      Math.floor(options?.maxResults ?? MAX_REFERENCES),
    );
    const hits = this.references(
      filePath,
      Math.floor(line),
      Math.floor(column),
    );
    return hits.slice(0, maxResults);
  }

  /**
   * V27: Hover / QuickInfo — inferred type signature + JSDoc at position.
   */
  hoverSignature(
    filePath: string,
    line: number,
    column: number,
  ): TsHoverInfo | null {
    if (!this.available || this._disposed) return null;
    if (
      !Number.isFinite(line) ||
      !Number.isFinite(column) ||
      line < 1 ||
      column < 1
    ) {
      return null;
    }
    const service = this.ensureService();
    if (!service) return null;

    const absolute = this.resolveAbsolute(filePath);
    this.openFile(filePath);
    const sourceFile = service.getProgram()?.getSourceFile(absolute);
    if (!sourceFile) return null;

    let offset: number;
    try {
      offset = positionToOffset(sourceFile, Math.floor(line), Math.floor(column));
    } catch {
      return null;
    }

    const info = service.getQuickInfoAtPosition(absolute, offset);
    if (!info) return null;

    const signature = ts.displayPartsToString(info.displayParts ?? []);
    const documentation = ts.displayPartsToString(info.documentation ?? []);
    const rel = this.toRelative(absolute);
    const loc = offsetToLocation(sourceFile, info.textSpan.start, info.textSpan.length);

    return {
      file: rel,
      line: loc.line,
      column: loc.column,
      signature,
      ...(documentation ? { documentation } : {}),
      ...(info.kind ? { kind: info.kind } : {}),
      displayText: signature,
    };
  }

  /**
   * V27: Fuzzy workspace symbol search (classes, functions, interfaces, types…).
   * Uses LanguageService NavigateTo — no upfront index build.
   */
  workspaceSymbols(
    query: string,
    options?: TsWorkspaceSymbolsOptions,
  ): TsWorkspaceSymbolHit[] {
    if (!this.available || this._disposed) return [];
    const trimmed = query.trim();
    if (!trimmed) return [];
    const service = this.ensureService();
    if (!service) return [];

    const maxResults = Math.max(
      1,
      Math.floor(options?.maxResults ?? MAX_WORKSPACE_SYMBOLS),
    );
    // Request a wider NavigateTo window, then prefer exact / prefix workspace hits.
    const items = service.getNavigateToItems(trimmed, Math.max(64, maxResults * 4));
    const scored: Array<{ score: number; hit: TsWorkspaceSymbolHit }> = [];
    const seen = new Set<string>();

    for (const item of items) {
      const rel = this.safeRelative(item.fileName);
      if (!rel || shouldExcludePath(rel)) continue;

      this.openFile(rel);
      const sourceFile =
        service.getProgram()?.getSourceFile(item.fileName) ??
        (existsSync(item.fileName)
          ? ts.createSourceFile(
              item.fileName,
              this.readSnapshotOrDisk(item.fileName),
              DEFAULT_SCRIPT_TARGET,
              true,
              scriptKindForPath(item.fileName),
            )
          : undefined);
      if (!sourceFile) continue;

      const loc = offsetToLocation(
        sourceFile,
        item.textSpan.start,
        item.textSpan.length,
      );
      const key = `${rel}:${loc.line}:${loc.column}:${item.name}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const nameLower = item.name.toLowerCase();
      const queryLower = trimmed.toLowerCase();
      let score = 0;
      if (nameLower === queryLower) score += 100;
      else if (nameLower.startsWith(queryLower)) score += 60;
      else if (nameLower.includes(queryLower)) score += 30;
      if (item.matchKind === "exact") score += 20;
      else if (item.matchKind === "prefix") score += 10;

      scored.push({
        score,
        hit: {
          file: rel,
          line: loc.line,
          column: loc.column,
          endLine: loc.endLine,
          endColumn: loc.endColumn,
          name: item.name,
          kind: item.kind,
          ...(item.containerName ? { containerName: item.containerName } : {}),
          ...(item.matchKind ? { matchKind: item.matchKind } : {}),
          snippet: lineSnippetFromSource(sourceFile, loc.line),
        },
      });
    }

    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.hit.name.localeCompare(b.hit.name) ||
        a.hit.file.localeCompare(b.hit.file),
    );
    return scored.slice(0, maxResults).map((entry) => entry.hit);
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this.service?.dispose();
    this.service = undefined;
    this.host = undefined;
    this.documentRegistry = undefined;
    this.snapshots.clear();
  }

  private definitionBySymbol(symbolName: string): TsSymbolHit | null {
    const service = this.ensureService();
    if (!service) return null;
    const trimmed = symbolName.trim();
    if (!trimmed) return null;

    const items = service.getNavigateToItems(trimmed, 64);
    const workspaceItems = items.filter((item) => {
      const rel = this.safeRelative(item.fileName);
      return Boolean(rel) && !shouldExcludePath(rel!);
    });
    const exact = workspaceItems.filter((item) => item.name === trimmed);
    const pick = exact[0] ?? workspaceItems[0];
    if (!pick) return null;

    const sourceFile =
      service.getProgram()?.getSourceFile(pick.fileName) ??
      (existsSync(pick.fileName)
        ? ts.createSourceFile(
            pick.fileName,
            readFileSync(pick.fileName, "utf8"),
            DEFAULT_SCRIPT_TARGET,
            true,
            scriptKindForPath(pick.fileName),
          )
        : undefined);
    if (!sourceFile) return null;
    const loc = offsetToLocation(
      sourceFile,
      pick.textSpan.start,
      pick.textSpan.length,
    );
    return {
      file: this.toRelative(pick.fileName),
      line: loc.line,
      column: loc.column,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      name: pick.name,
      kind: pick.kind,
      isDefinition: true,
    };
  }

  private columnOfSymbolOnLine(
    sourceFile: ts.SourceFile,
    line: number,
    symbol: string,
  ): number | undefined {
    const text = sourceFile.getFullText();
    const lines = text.split(/\r?\n/u);
    const row = lines[line - 1];
    if (!row) return undefined;
    // Prefer whole-identifier match.
    const re = new RegExp(
      `(^|[^A-Za-z0-9_$])(${escapeRegExp(symbol)})(?![A-Za-z0-9_$])`,
      "u",
    );
    const match = re.exec(row);
    if (match && match.index !== undefined) {
      const prefix = match[1] ?? "";
      return match.index + prefix.length + 1; // 1-based
    }
    const idx = row.indexOf(symbol);
    if (idx < 0) return undefined;
    return idx + 1;
  }

  private mapDiagnostics(
    diagnostics: readonly ts.Diagnostic[],
  ): TsDiagEntry[] {
    const out: TsDiagEntry[] = [];
    for (const diagnostic of diagnostics) {
      if (diagnostic.file === undefined || diagnostic.start === undefined) {
        continue;
      }
      const rel = this.safeRelative(diagnostic.file.fileName);
      if (!rel || shouldExcludePath(rel)) continue;
      const loc = offsetToLocation(
        diagnostic.file,
        diagnostic.start,
        diagnostic.length ?? 0,
      );
      const code = `TS${diagnostic.code}`;
      const message = ts.flattenDiagnosticMessageText(
        diagnostic.messageText,
        "\n",
      );
      out.push({
        file: rel,
        line: loc.line,
        column: loc.column,
        code,
        message,
        severity: mapCategory(diagnostic.category),
        text: `${rel}:${loc.line}:${loc.column} ${code}: ${message}`,
      });
    }
    return out;
  }

  private readSnapshotOrDisk(absolute: string): string {
    const snap = this.snapshots.get(absolute);
    if (snap) return snap.text;
    return readFileSync(absolute, "utf8");
  }

  private safeRelative(absolute: string): string | undefined {
    try {
      const rel = normalizeRel(relative(this.workspaceRoot, absolute));
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) return undefined;
      return rel;
    } catch {
      return undefined;
    }
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * After a successful edit/write on a `.ts`/`.tsx` file, collect inline
 * diagnostics (lazy-init). Returns [] for non-TS paths / unavailable services.
 */
export function collectInlineTsDiagnostics(input: {
  workspaceRoot: string;
  filePath: string;
}): TsDiagEntry[] {
  if (!isTsEditPath(input.filePath)) return [];
  try {
    const service = getOrCreateTsLanguageService(input.workspaceRoot);
    if (!service.available) return [];
    // Prefer disk contents after a successful write.
    service.invalidateFile(input.filePath);
    return service.getFileDiagnostics(input.filePath);
  } catch {
    return [];
  }
}
