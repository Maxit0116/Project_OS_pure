/**
 * V5-2 in-process TypeScript LanguageService bridge.
 *
 * Wraps `ts.createLanguageService` with versioned file snapshots so edits
 * invalidate only touched files (no cold `tsc` process restart). Scoped to a
 * workspace `tsconfig.json` when present; otherwise reports unavailable and
 * returns empty/graceful results.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import ts from "typescript";

import {
  assertWorkspaceRelative,
  normalizeWorkspaceRelative,
  toWorkspaceRelative,
} from "../path-safety.js";

const DEFAULT_SCRIPT_TARGET = ts.ScriptTarget.ES2022;
const DEFAULT_SNIPPET_RADIUS = 0;

export interface SymbolLocation {
  path: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}

export interface DefinitionResult extends SymbolLocation {
  name: string;
  kind: string;
  signature?: string;
  containerName?: string;
}

export interface ReferenceResult extends SymbolLocation {
  snippet: string;
  isDefinition: boolean;
}

export interface TypeInfoResult {
  path: string;
  line: number;
  column: number;
  displayType: string;
  documentation?: string;
  tags?: string[];
  symbolName?: string;
}

export interface BridgeDiagnostic {
  path: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  code: string;
  source: "typescript";
  category: "syntactic" | "semantic";
}

export interface TypeScriptSymbolBridgeOptions {
  /** Absolute workspace root. */
  workspaceRoot: string;
  /** Optional workspace-relative or absolute path to tsconfig (default: tsconfig.json). */
  tsconfigPath?: string;
  /**
   * When true, create a synthetic LanguageService even without tsconfig,
   * loading only files that are explicitly opened/updated. Default false —
   * callers get graceful empty results when no project config exists.
   */
  allowSyntheticProject?: boolean;
}

interface Snapshot {
  version: number;
  text: string;
  scriptKind: ts.ScriptKind;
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

function isTypeScriptLike(path: string): boolean {
  return /\.[cm]?[jt]sx?$/u.test(path);
}

function mapDiagnosticCategory(
  category: ts.DiagnosticCategory,
): BridgeDiagnostic["severity"] {
  switch (category) {
    case ts.DiagnosticCategory.Error:
      return "error";
    case ts.DiagnosticCategory.Warning:
      return "warning";
    case ts.DiagnosticCategory.Suggestion:
      return "hint";
    default:
      return "info";
  }
}

function positionToOffset(
  sourceFile: ts.SourceFile,
  line: number,
  column: number,
): number {
  // Tools use 1-based line/column; TypeScript uses 0-based.
  const lineIndex = Math.max(0, line - 1);
  const colIndex = Math.max(0, column - 1);
  return sourceFile.getPositionOfLineAndCharacter(lineIndex, colIndex);
}

function offsetToLocation(
  sourceFile: ts.SourceFile,
  start: number,
  length = 0,
): Pick<SymbolLocation, "line" | "column" | "endLine" | "endColumn"> {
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

function findTsconfig(
  workspaceRoot: string,
  preferred?: string,
): string | undefined {
  if (preferred) {
    const candidate = preferred.startsWith("/")
      ? preferred
      : join(workspaceRoot, preferred);
    if (existsSync(candidate)) return candidate;
  }
  for (const name of ["tsconfig.json", "tsconfig.build.json"]) {
    const candidate = join(workspaceRoot, name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * In-process TypeScript LanguageService host with versioned file snapshots.
 */
export class TypeScriptSymbolBridge {
  readonly workspaceRoot: string;
  readonly available: boolean;
  readonly tsconfigPath: string | undefined;
  readonly reasonUnavailable: string | undefined;

  private readonly snapshots = new Map<string, Snapshot>();
  private readonly fileNames: string[] = [];
  private readonly compilerOptions: ts.CompilerOptions;
  private readonly service: ts.LanguageService | undefined;
  private readonly host: ts.LanguageServiceHost | undefined;
  private _disposed = false;

  get disposed(): boolean {
    return this._disposed;
  }

  constructor(options: TypeScriptSymbolBridgeOptions) {
    this.workspaceRoot = resolve(options.workspaceRoot);
    const tsconfigPath = findTsconfig(
      this.workspaceRoot,
      options.tsconfigPath,
    );
    this.tsconfigPath = tsconfigPath;

    if (!tsconfigPath) {
      if (!options.allowSyntheticProject) {
        this.available = false;
        this.reasonUnavailable =
          "No tsconfig.json found in workspace — TypeScript LanguageService unavailable";
        this.compilerOptions = {};
        return;
      }
      this.available = true;
      this.reasonUnavailable = undefined;
      this.compilerOptions = {
        target: DEFAULT_SCRIPT_TARGET,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        allowJs: true,
        checkJs: false,
        jsx: ts.JsxEmit.ReactJSX,
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
      };
    } else {
      const configFile = ts.readConfigFile(tsconfigPath, (path) =>
        readFileSync(path, "utf8"),
      );
      if (configFile.error) {
        this.available = false;
        this.reasonUnavailable = ts.flattenDiagnosticMessageText(
          configFile.error.messageText,
          "\n",
        );
        this.compilerOptions = {};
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
        // Keep analysis fast for agent queries.
        noEmit: true,
        skipLibCheck: parsed.options.skipLibCheck ?? true,
      };
      for (const fileName of parsed.fileNames) {
        if (!isTypeScriptLike(fileName)) continue;
        this.fileNames.push(fileName);
      }
      this.available = true;
      this.reasonUnavailable = undefined;
    }

    const snapshots = this.snapshots;
    const fileNames = this.fileNames;
    const workspaceRoot = this.workspaceRoot;
    const compilerOptions = this.compilerOptions;

    // Cast: exactOptionalPropertyTypes disagrees with TS's optional host hooks.
    const host = {
      getCompilationSettings: () => compilerOptions,
      getScriptFileNames: () => {
        const names = new Set(fileNames);
        for (const opened of snapshots.keys()) {
          names.add(opened);
        }
        return [...names];
      },
      getScriptVersion: (fileName: string) => {
        const snap = snapshots.get(fileName);
        if (snap) return String(snap.version);
        // ts.sys (not node:fs stat.mtimeMs) — workbench typecheck uses a
        // node-compat stub whose Stats type has no mtimeMs.
        const modified = ts.sys.getModifiedTime?.(fileName);
        return modified ? String(modified.getTime()) : "0";
      },
      getScriptSnapshot: (fileName: string) => {
        const snap = snapshots.get(fileName);
        if (snap) {
          return ts.ScriptSnapshot.fromString(snap.text);
        }
        if (!existsSync(fileName)) return undefined;
        try {
          const text = readFileSync(fileName, "utf8");
          return ts.ScriptSnapshot.fromString(text);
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
    this.service = ts.createLanguageService(host, ts.createDocumentRegistry());
  }

  /** Absolute path for a workspace-relative file. */
  resolvePath(relativePath: string): string {
    const rel = assertWorkspaceRelative(relativePath);
    return resolve(this.workspaceRoot, rel);
  }

  /** Workspace-relative path for an absolute file inside the workspace. */
  toRelative(absolutePath: string): string {
    try {
      return toWorkspaceRelative(this.workspaceRoot, absolutePath);
    } catch {
      return normalizeWorkspaceRelative(
        relative(this.workspaceRoot, absolutePath),
      );
    }
  }

  /**
   * Push an in-memory edit. Bumps the script version so only this file is
   * re-checked by the LanguageService (incremental).
   */
  updateFile(relativePath: string, content: string): void {
    this.ensureAlive();
    const absolute = this.resolvePath(relativePath);
    const existing = this.snapshots.get(absolute);
    this.snapshots.set(absolute, {
      version: (existing?.version ?? 0) + 1,
      text: content,
      scriptKind: scriptKindForPath(absolute),
    });
    if (!this.fileNames.includes(absolute) && isTypeScriptLike(absolute)) {
      this.fileNames.push(absolute);
    }
  }

  /** Drop the in-memory snapshot and re-read from disk on next query. */
  invalidateFile(relativePath: string): void {
    this.ensureAlive();
    const absolute = this.resolvePath(relativePath);
    const existing = this.snapshots.get(absolute);
    if (existing) {
      this.snapshots.set(absolute, {
        ...existing,
        version: existing.version + 1,
        text: existsSync(absolute) ? readFileSync(absolute, "utf8") : "",
      });
    }
  }

  /** Open a file from disk into the snapshot map (no-op if already open). */
  openFile(relativePath: string): void {
    this.ensureAlive();
    const absolute = this.resolvePath(relativePath);
    if (this.snapshots.has(absolute)) return;
    if (!existsSync(absolute)) return;
    this.snapshots.set(absolute, {
      version: 1,
      text: readFileSync(absolute, "utf8"),
      scriptKind: scriptKindForPath(absolute),
    });
    if (!this.fileNames.includes(absolute) && isTypeScriptLike(absolute)) {
      this.fileNames.push(absolute);
    }
  }

  getDefinition(
    file: string,
    line: number,
    column: number,
  ): DefinitionResult | null {
    if (!this.available || !this.service) return null;
    this.ensureAlive();
    const absolute = this.resolvePath(file);
    this.openFile(file);
    const sourceFile = this.service.getProgram()?.getSourceFile(absolute);
    if (!sourceFile) return null;

    let offset: number;
    try {
      offset = positionToOffset(sourceFile, line, column);
    } catch {
      return null;
    }

    const defs =
      this.service.getDefinitionAtPosition(absolute, offset) ??
      this.service.getTypeDefinitionAtPosition(absolute, offset);
    if (!defs || defs.length === 0) return null;

    const primary = defs[0]!;
    const defFile =
      this.service.getProgram()?.getSourceFile(primary.fileName) ??
      ts.createSourceFile(
        primary.fileName,
        readFileSync(primary.fileName, "utf8"),
        DEFAULT_SCRIPT_TARGET,
        true,
        scriptKindForPath(primary.fileName),
      );
    const loc = offsetToLocation(
      defFile,
      primary.textSpan.start,
      primary.textSpan.length,
    );
    const quickInfo = this.service.getQuickInfoAtPosition(
      primary.fileName,
      primary.textSpan.start,
    );
    const signature = quickInfo
      ? ts.displayPartsToString(quickInfo.displayParts)
      : undefined;

    return {
      path: this.toRelative(primary.fileName),
      line: loc.line,
      column: loc.column,
      ...(loc.endLine !== undefined ? { endLine: loc.endLine } : {}),
      ...(loc.endColumn !== undefined ? { endColumn: loc.endColumn } : {}),
      name: primary.name,
      kind: primary.kind,
      ...(signature ? { signature } : {}),
      ...(primary.containerName ? { containerName: primary.containerName } : {}),
    };
  }

  getDefinitionBySymbol(symbolName: string): DefinitionResult | null {
    if (!this.available || !this.service) return null;
    this.ensureAlive();
    const trimmed = symbolName.trim();
    if (!trimmed) return null;

    const items = this.service.getNavigateToItems(trimmed, /*searchValueLimit*/ 64);
    const inWorkspace = (fileName: string): boolean => {
      const rel = this.safeRelative(fileName);
      return Boolean(rel) && !rel!.includes("node_modules/");
    };
    const isDefinitionKind = (kind: string): boolean =>
      kind === ts.ScriptElementKind.functionElement ||
      kind === ts.ScriptElementKind.classElement ||
      kind === ts.ScriptElementKind.interfaceElement ||
      kind === ts.ScriptElementKind.typeElement ||
      kind === ts.ScriptElementKind.constElement ||
      kind === ts.ScriptElementKind.letElement ||
      kind === ts.ScriptElementKind.variableElement ||
      kind === ts.ScriptElementKind.memberFunctionElement ||
      kind === ts.ScriptElementKind.memberVariableElement ||
      kind === ts.ScriptElementKind.memberGetAccessorElement ||
      kind === ts.ScriptElementKind.memberSetAccessorElement ||
      kind === ts.ScriptElementKind.enumElement ||
      kind === ts.ScriptElementKind.alias;

    const workspaceItems = items.filter((item) => inWorkspace(item.fileName));
    const exact = workspaceItems.filter(
      (item) => item.name === trimmed && isDefinitionKind(item.kind),
    );
    const pick =
      exact[0] ??
      workspaceItems.find((item) => item.name === trimmed) ??
      workspaceItems[0];
    if (!pick) return null;

    const sourceFile =
      this.service.getProgram()?.getSourceFile(pick.fileName) ??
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
    // Prefer a position inside the identifier — start can land on trivia.
    const infoOffset =
      pick.textSpan.length > 0
        ? pick.textSpan.start + Math.min(1, pick.textSpan.length - 1)
        : pick.textSpan.start;
    const quickInfo =
      this.service.getQuickInfoAtPosition(pick.fileName, infoOffset) ??
      this.service.getQuickInfoAtPosition(pick.fileName, pick.textSpan.start);
    const signature = quickInfo
      ? ts.displayPartsToString(quickInfo.displayParts)
      : `${pick.kind} ${pick.name}`.trim();

    return {
      path: this.toRelative(pick.fileName),
      line: loc.line,
      column: loc.column,
      ...(loc.endLine !== undefined ? { endLine: loc.endLine } : {}),
      ...(loc.endColumn !== undefined ? { endColumn: loc.endColumn } : {}),
      name: pick.name,
      kind: pick.kind,
      signature,
      ...(pick.containerName ? { containerName: pick.containerName } : {}),
    };
  }

  findReferences(
    file: string,
    line: number,
    column: number,
  ): ReferenceResult[] {
    if (!this.available || !this.service) return [];
    this.ensureAlive();
    const absolute = this.resolvePath(file);
    this.openFile(file);
    const sourceFile = this.service.getProgram()?.getSourceFile(absolute);
    if (!sourceFile) return [];

    let offset: number;
    try {
      offset = positionToOffset(sourceFile, line, column);
    } catch {
      return [];
    }

    const referenced = this.service.findReferences(absolute, offset);
    if (!referenced) return [];

    const results: ReferenceResult[] = [];
    for (const entry of referenced) {
      for (const ref of entry.references) {
        const refFile =
          this.service.getProgram()?.getSourceFile(ref.fileName) ??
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
        // Skip default-lib / node_modules noise.
        const rel = this.safeRelative(ref.fileName);
        if (!rel || rel.includes("node_modules/")) continue;

        const loc = offsetToLocation(
          refFile,
          ref.textSpan.start,
          ref.textSpan.length,
        );
        const lineText = this.lineSnippet(
          refFile,
          loc.line,
          DEFAULT_SNIPPET_RADIUS,
        );
        results.push({
          path: rel,
          line: loc.line,
          column: loc.column,
          ...(loc.endLine !== undefined ? { endLine: loc.endLine } : {}),
          ...(loc.endColumn !== undefined ? { endColumn: loc.endColumn } : {}),
          snippet: lineText,
          isDefinition: ref.isDefinition === true,
        });
      }
    }
    return results;
  }

  getTypeInfo(
    file: string,
    line: number,
    column: number,
  ): TypeInfoResult | null {
    if (!this.available || !this.service) return null;
    this.ensureAlive();
    const absolute = this.resolvePath(file);
    this.openFile(file);
    const sourceFile = this.service.getProgram()?.getSourceFile(absolute);
    if (!sourceFile) return null;

    let offset: number;
    try {
      offset = positionToOffset(sourceFile, line, column);
    } catch {
      return null;
    }

    const info = this.service.getQuickInfoAtPosition(absolute, offset);
    if (!info) return null;

    const displayType = ts.displayPartsToString(info.displayParts);
    const documentation = ts.displayPartsToString(info.documentation);
    const tags =
      info.tags?.map((tag) => {
        const text = ts.displayPartsToString(tag.text);
        return text ? `@${tag.name} ${text}` : `@${tag.name}`;
      }) ?? [];

    // Prefer the leading identifier token from displayParts when present.
    const symbolName =
      info.displayParts?.find((part) => part.kind === "localName")?.text ??
      info.displayParts?.find((part) => part.kind === "functionName")?.text ??
      info.displayParts?.find((part) => part.kind === "className")?.text ??
      info.displayParts?.find((part) => part.kind === "interfaceName")?.text;

    return {
      path: this.toRelative(absolute),
      line,
      column,
      displayType,
      ...(documentation ? { documentation } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(symbolName ? { symbolName } : {}),
    };
  }

  getFileDiagnostics(files?: readonly string[]): BridgeDiagnostic[] {
    if (!this.available || !this.service) return [];
    this.ensureAlive();

    const targets: string[] =
      files && files.length > 0
        ? files.map((file) => {
            this.openFile(file);
            return this.resolvePath(file);
          })
        : [...this.host!.getScriptFileNames()].filter(
            (name) =>
              isTypeScriptLike(name) &&
              !name.includes("node_modules") &&
              this.safeRelative(name) !== undefined,
          );

    const out: BridgeDiagnostic[] = [];
    for (const absolute of targets) {
      if (!isTypeScriptLike(absolute)) continue;
      const rel = this.safeRelative(absolute);
      if (!rel) continue;

      const syntactic = this.service.getSyntacticDiagnostics(absolute);
      const semantic = this.service.getSemanticDiagnostics(absolute);
      out.push(
        ...this.mapDiagnostics(syntactic, "syntactic"),
        ...this.mapDiagnostics(semantic, "semantic"),
      );
    }

    // Stable order: path, line, column.
    out.sort((a, b) => {
      if (a.path !== b.path) return a.path.localeCompare(b.path);
      if (a.line !== b.line) return a.line - b.line;
      return a.column - b.column;
    });
    return out;
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this.service?.dispose();
    this.snapshots.clear();
  }

  private ensureAlive(): void {
    if (this._disposed) {
      throw new Error("TypeScriptSymbolBridge has been disposed");
    }
  }

  private readSnapshotOrDisk(absolute: string): string {
    const snap = this.snapshots.get(absolute);
    if (snap) return snap.text;
    return readFileSync(absolute, "utf8");
  }

  private safeRelative(absolute: string): string | undefined {
    try {
      const rel = relative(this.workspaceRoot, absolute).replace(/\\/g, "/");
      if (!rel || rel.startsWith("..") || rel.startsWith("/")) return undefined;
      return rel;
    } catch {
      return undefined;
    }
  }

  private lineSnippet(
    sourceFile: ts.SourceFile,
    line: number,
    _radius: number,
  ): string {
    const text = sourceFile.getFullText();
    const lines = text.split(/\r?\n/u);
    const index = Math.max(0, Math.min(lines.length - 1, line - 1));
    return (lines[index] ?? "").trimEnd();
  }

  private mapDiagnostics(
    diagnostics: readonly ts.Diagnostic[],
    category: BridgeDiagnostic["category"],
  ): BridgeDiagnostic[] {
    const out: BridgeDiagnostic[] = [];
    for (const diagnostic of diagnostics) {
      if (diagnostic.file === undefined || diagnostic.start === undefined) {
        continue;
      }
      const rel = this.safeRelative(diagnostic.file.fileName);
      if (!rel) continue;
      const loc = offsetToLocation(
        diagnostic.file,
        diagnostic.start,
        diagnostic.length ?? 0,
      );
      out.push({
        path: rel,
        line: loc.line,
        column: loc.column,
        ...(loc.endLine !== undefined ? { endLine: loc.endLine } : {}),
        ...(loc.endColumn !== undefined ? { endColumn: loc.endColumn } : {}),
        severity: mapDiagnosticCategory(diagnostic.category),
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        code: `TS${diagnostic.code}`,
        source: "typescript",
        category,
      });
    }
    return out;
  }
}

/** Factory that returns a bridge (possibly unavailable) without throwing. */
export function createTypeScriptSymbolBridge(
  workspaceRoot: string,
  options?: Omit<TypeScriptSymbolBridgeOptions, "workspaceRoot">,
): TypeScriptSymbolBridge {
  return new TypeScriptSymbolBridge({
    workspaceRoot,
    ...(options?.tsconfigPath ? { tsconfigPath: options.tsconfigPath } : {}),
    ...(options?.allowSyntheticProject !== undefined
      ? { allowSyntheticProject: options.allowSyntheticProject }
      : {}),
  });
}
