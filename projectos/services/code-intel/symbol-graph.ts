/**
 * Multi-language incremental symbol & dependency graph.
 *
 * TypeScript/JavaScript use the TypeScript compiler API. Python, Go, and Rust
 * use deterministic structural extractors, with an optional TreeSitterAdapter
 * plugin slot for external grammar packs.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";

import ts from "typescript";

import type {
  CodeSymbol,
  FileFingerprint,
  FileSymbolRecord,
  ImportRecord,
  SupportedLanguage,
  SymbolGraphIndexStats,
  SymbolKind,
  SymbolReference,
  TreeSitterAdapter,
} from "./types.js";

const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
]);

const SKIP_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".projectos",
  ".codegraph",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
]);

const TS_LIKE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

export interface SymbolGraphOptions {
  root: string;
  treeSitterAdapter?: TreeSitterAdapter;
  /** Extra path prefixes (repo-relative) to skip while walking. */
  skipPrefixes?: string[];
}

export class SymbolGraph {
  readonly root: string;
  private readonly files = new Map<string, FileSymbolRecord>();
  private readonly dependencies = new Map<string, Set<string>>();
  private readonly importers = new Map<string, Set<string>>();
  private readonly definitions = new Map<string, CodeSymbol[]>();
  private readonly references = new Map<string, SymbolReference[]>();
  private treeSitterAdapter: TreeSitterAdapter | undefined;
  private readonly skipPrefixes: string[];

  constructor(options: SymbolGraphOptions) {
    this.root = resolve(options.root);
    this.treeSitterAdapter = options.treeSitterAdapter;
    this.skipPrefixes = (options.skipPrefixes ?? []).map(normalizeRel);
  }

  setTreeSitterAdapter(adapter: TreeSitterAdapter | undefined): void {
    this.treeSitterAdapter = adapter;
  }

  getFile(path: string): FileSymbolRecord | undefined {
    return this.files.get(normalizeRel(path));
  }

  listFiles(): FileSymbolRecord[] {
    return [...this.files.values()].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
  }

  getDependencies(path: string): string[] {
    const key = normalizeRel(path);
    return [...(this.dependencies.get(key) ?? [])].sort();
  }

  getImporters(path: string): string[] {
    const key = normalizeRel(path);
    return [...(this.importers.get(key) ?? [])].sort();
  }

  findSymbolDefinitions(name: string): CodeSymbol[] {
    return [...(this.definitions.get(name) ?? [])];
  }

  findSymbolReferences(name: string): SymbolReference[] {
    return [...(this.references.get(name) ?? [])];
  }

  /**
   * Walk the workspace (or the provided relative paths) and incrementally
   * update the graph. Unchanged fingerprints are skipped; missing files prune.
   */
  index(paths?: string[]): SymbolGraphIndexStats {
    const stats: SymbolGraphIndexStats = {
      scanned: 0,
      indexed: 0,
      skippedUnchanged: 0,
      pruned: 0,
      errors: 0,
    };

    const targets =
      paths && paths.length > 0
        ? paths.map(normalizeRel)
        : this.walkSourceFiles();

    const seen = new Set<string>();
    for (const rel of targets) {
      seen.add(rel);
      stats.scanned += 1;
      try {
        const abs = join(this.root, rel);
        if (!existsSync(abs) || !statSync(abs).isFile()) {
          if (this.files.has(rel)) {
            this.removeFile(rel);
            stats.pruned += 1;
          }
          continue;
        }
        const fingerprint = fingerprintFile(abs);
        const existing = this.files.get(rel);
        if (
          existing &&
          existing.fingerprint.mtimeMs === fingerprint.mtimeMs &&
          existing.fingerprint.sha256 === fingerprint.sha256
        ) {
          stats.skippedUnchanged += 1;
          continue;
        }
        const source = readFileSync(abs, "utf8");
        const record = this.extractFile(rel, source, fingerprint);
        this.upsertFile(record);
        stats.indexed += 1;
      } catch {
        stats.errors += 1;
      }
    }

    if (!paths || paths.length === 0) {
      for (const known of [...this.files.keys()]) {
        if (!seen.has(known)) {
          this.removeFile(known);
          stats.pruned += 1;
        }
      }
    } else {
      for (const rel of paths.map(normalizeRel)) {
        const abs = join(this.root, rel);
        if (!existsSync(abs) && this.files.has(rel)) {
          this.removeFile(rel);
          stats.pruned += 1;
        }
      }
    }

    this.rebuildEdgesAndLookups();
    return stats;
  }

  private walkSourceFiles(): string[] {
    const out: string[] = [];
    const visit = (absDir: string): void => {
      let entries;
      try {
        entries = readdirSync(absDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith(".") && entry.name !== ".projectos") {
          if (entry.name !== "." && SKIP_DIR_NAMES.has(entry.name)) continue;
          if (entry.isDirectory() && SKIP_DIR_NAMES.has(entry.name)) continue;
        }
        const abs = join(absDir, entry.name);
        const rel = normalizeRel(relative(this.root, abs));
        if (this.shouldSkip(rel)) continue;
        if (entry.isDirectory()) {
          if (SKIP_DIR_NAMES.has(entry.name)) continue;
          visit(abs);
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = extname(entry.name).toLowerCase();
        if (!SOURCE_EXTENSIONS.has(ext)) continue;
        out.push(rel);
      }
    };
    visit(this.root);
    return out.sort();
  }

  private shouldSkip(rel: string): boolean {
    if (!rel || rel.startsWith("..")) return true;
    const parts = rel.split("/");
    if (parts.some((part) => SKIP_DIR_NAMES.has(part))) return true;
    return this.skipPrefixes.some(
      (prefix) => rel === prefix || rel.startsWith(`${prefix}/`),
    );
  }

  private extractFile(
    rel: string,
    source: string,
    fingerprint: FileFingerprint,
  ): FileSymbolRecord {
    const language = languageForPath(rel);
    const adapter = this.treeSitterAdapter;
    if (
      adapter &&
      language !== "typescript" &&
      language !== "javascript" &&
      adapter.supports(language)
    ) {
      const extracted = adapter.extract({ path: rel, source, language });
      return {
        path: rel,
        language,
        fingerprint,
        symbols: extracted.symbols.map((symbol) => ({
          ...symbol,
          path: rel,
          language,
        })),
        imports: extracted.imports.map((item) =>
          resolveImportRecord(this.root, rel, item),
        ),
        exports: extracted.exports,
      };
    }

    if (TS_LIKE.has(extname(rel).toLowerCase())) {
      return extractTypeScriptFile(this.root, rel, source, fingerprint, language);
    }
    if (language === "python") {
      return extractPythonFile(this.root, rel, source, fingerprint);
    }
    if (language === "go") {
      return extractGoFile(this.root, rel, source, fingerprint);
    }
    if (language === "rust") {
      return extractRustFile(this.root, rel, source, fingerprint);
    }
    return {
      path: rel,
      language,
      fingerprint,
      symbols: [],
      imports: [],
      exports: [],
    };
  }

  private upsertFile(record: FileSymbolRecord): void {
    this.files.set(record.path, record);
  }

  private removeFile(rel: string): void {
    this.files.delete(normalizeRel(rel));
  }

  private rebuildEdgesAndLookups(): void {
    this.dependencies.clear();
    this.importers.clear();
    this.definitions.clear();
    this.references.clear();

    for (const record of this.files.values()) {
      const deps = new Set<string>();
      for (const edge of record.imports) {
        if (!edge.resolvedPath) continue;
        deps.add(edge.resolvedPath);
        let importers = this.importers.get(edge.resolvedPath);
        if (!importers) {
          importers = new Set();
          this.importers.set(edge.resolvedPath, importers);
        }
        importers.add(record.path);
      }
      this.dependencies.set(record.path, deps);

      for (const symbol of record.symbols) {
        const defs = this.definitions.get(symbol.name) ?? [];
        defs.push(symbol);
        this.definitions.set(symbol.name, defs);
        const refs = this.references.get(symbol.name) ?? [];
        refs.push({
          path: symbol.path,
          name: symbol.name,
          line: symbol.startLine,
          isDefinition: true,
        });
        this.references.set(symbol.name, refs);
      }
    }

    // Reference scan: for each imported file's exported symbols, count the
    // importer as a reference when the name appears in source text.
    for (const record of this.files.values()) {
      let source = "";
      try {
        source = readFileSync(join(this.root, record.path), "utf8");
      } catch {
        continue;
      }
      const lines = source.split(/\r?\n/u);
      for (const dep of this.dependencies.get(record.path) ?? []) {
        const depRecord = this.files.get(dep);
        if (!depRecord) continue;
        for (const symbol of depRecord.symbols) {
          if (!symbol.exported) continue;
          const hits = findNameLines(lines, symbol.name);
          if (hits.length === 0) continue;
          const refs = this.references.get(symbol.name) ?? [];
          for (const line of hits) {
            if (
              refs.some(
                (ref) =>
                  ref.path === record.path &&
                  ref.line === line &&
                  !ref.isDefinition,
              )
            ) {
              continue;
            }
            refs.push({
              path: record.path,
              name: symbol.name,
              line,
              isDefinition: false,
            });
          }
          this.references.set(symbol.name, refs);
        }
      }

      // Local non-definition mentions of symbols defined in this file.
      for (const symbol of record.symbols) {
        const hits = findNameLines(lines, symbol.name);
        const refs = this.references.get(symbol.name) ?? [];
        for (const line of hits) {
          if (line === symbol.startLine) continue;
          if (
            refs.some(
              (ref) =>
                ref.path === record.path &&
                ref.line === line &&
                !ref.isDefinition,
            )
          ) {
            continue;
          }
          refs.push({
            path: record.path,
            name: symbol.name,
            line,
            isDefinition: false,
          });
        }
        this.references.set(symbol.name, refs);
      }
    }
  }
}

export function languageForPath(path: string): SupportedLanguage {
  const ext = extname(path).toLowerCase();
  if (ext === ".ts" || ext === ".tsx") return "typescript";
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs") {
    return "javascript";
  }
  if (ext === ".py") return "python";
  if (ext === ".go") return "go";
  if (ext === ".rs") return "rust";
  return "unknown";
}

export function fingerprintFile(absPath: string): FileFingerprint {
  const st = statSync(absPath);
  const sha256 = createHash("sha256")
    .update(readFileSync(absPath))
    .digest("hex");
  return { mtimeMs: Math.trunc(st.mtimeMs), sha256 };
}

export function normalizeRel(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\/+/u, "").replace(/^\/+/u, "");
}

function resolveImportRecord(
  root: string,
  fromRel: string,
  item: ImportRecord,
): ImportRecord {
  const resolved = resolveSpecifier(root, fromRel, item.specifier);
  if (!resolved) return { specifier: item.specifier };
  return { specifier: item.specifier, resolvedPath: resolved };
}

function resolveSpecifier(
  root: string,
  fromRel: string,
  specifier: string,
): string | undefined {
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) return undefined;
  const fromAbs = join(root, dirname(fromRel));
  const candidate = resolve(fromAbs, specifier);
  const relRoot = resolve(root);
  if (!(candidate === relRoot || candidate.startsWith(relRoot + sep))) {
    return undefined;
  }
  const tried = [
    candidate,
    `${candidate}.ts`,
    `${candidate}.tsx`,
    `${candidate}.js`,
    `${candidate}.jsx`,
    `${candidate}.mjs`,
    `${candidate}.cjs`,
    `${candidate}.py`,
    `${candidate}.go`,
    `${candidate}.rs`,
    join(candidate, "index.ts"),
    join(candidate, "index.tsx"),
    join(candidate, "index.js"),
    join(candidate, "index.py"),
    join(candidate, "mod.rs"),
    join(candidate, "lib.rs"),
  ];
  for (const abs of tried) {
    if (existsSync(abs) && statSync(abs).isFile()) {
      return normalizeRel(relative(root, abs));
    }
  }
  // Strip trailing .js/.jsx often used in TS ESM imports.
  const stripped = candidate.replace(/\.(js|jsx|mjs|cjs)$/u, "");
  if (stripped !== candidate) {
    for (const ext of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]) {
      const abs = `${stripped}${ext}`;
      if (existsSync(abs) && statSync(abs).isFile()) {
        return normalizeRel(relative(root, abs));
      }
    }
  }
  return undefined;
}

function findNameLines(lines: string[], name: string): number[] {
  if (!name) return [];
  const re = new RegExp(`\\b${escapeRegExp(name)}\\b`, "u");
  const hits: number[] = [];
  lines.forEach((line, index) => {
    if (re.test(line)) hits.push(index + 1);
  });
  return hits;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function scriptKindForPath(path: string): ts.ScriptKind {
  const ext = extname(path).toLowerCase();
  if (ext === ".tsx" || ext === ".jsx") return ts.ScriptKind.TSX;
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function lineOf(sourceFile: ts.SourceFile, pos: number): number {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
}

function endLineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return lineOf(sourceFile, node.getEnd());
}

function leadingDoc(
  sourceFile: ts.SourceFile,
  node: ts.Node,
): string | undefined {
  const ranges = ts.getLeadingCommentRanges(sourceFile.text, node.getFullStart());
  if (!ranges || ranges.length === 0) return undefined;
  const last = ranges[ranges.length - 1];
  if (!last) return undefined;
  const text = sourceFile.text.slice(last.pos, last.end).trim();
  return text.length > 0 ? text : undefined;
}

function extractTypeScriptFile(
  root: string,
  rel: string,
  source: string,
  fingerprint: FileFingerprint,
  language: SupportedLanguage,
): FileSymbolRecord {
  const sourceFile = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForPath(rel),
  );

  const symbols: CodeSymbol[] = [];
  const imports: ImportRecord[] = [];
  const exports: string[] = [];
  const exportNames = new Set<string>();

  const pushSymbol = (
    kind: SymbolKind,
    name: string,
    node: ts.Node,
    exported: boolean,
    signature: string,
  ): void => {
    const doc = leadingDoc(sourceFile, node);
    const symbol: CodeSymbol = {
      kind,
      name,
      exported,
      startLine: lineOf(sourceFile, node.getStart(sourceFile, false)),
      endLine: endLineOf(sourceFile, node),
      signature,
      path: rel,
      language,
    };
    if (doc) symbol.docComment = doc;
    symbols.push(symbol);
    if (exported) exportNames.add(name);
  };

  const visit = (node: ts.Node, exportedContext: boolean): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push(
        resolveImportRecord(root, rel, { specifier: node.moduleSpecifier.text }),
      );
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      imports.push(
        resolveImportRecord(root, rel, { specifier: node.moduleSpecifier.text }),
      );
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          exportNames.add(el.name.text);
        }
      }
    } else if (
      ts.isCallExpression(node) &&
      ((node.expression.kind === ts.SyntaxKind.ImportKeyword) ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteral(arg)) {
        imports.push(resolveImportRecord(root, rel, { specifier: arg.text }));
      }
    }

    const isExported =
      exportedContext ||
      hasExportModifier(node) ||
      (ts.isVariableStatement(node) && hasExportModifier(node));

    if (ts.isFunctionDeclaration(node) && node.name) {
      pushSymbol(
        "function",
        node.name.text,
        node,
        isExported,
        node
          .getText(sourceFile)
          .split(/\r?\n/u)[0]
          ?.replace(/\s*\{.*$/u, "")
          .trim() ?? node.name.text,
      );
    } else if (ts.isClassDeclaration(node) && node.name) {
      pushSymbol(
        "class",
        node.name.text,
        node,
        isExported,
        `class ${node.name.text}`,
      );
      for (const member of node.members) {
        if (
          (ts.isMethodDeclaration(member) || ts.isConstructorDeclaration(member)) &&
          member.name &&
          ts.isIdentifier(member.name)
        ) {
          pushSymbol(
            "method",
            member.name.text,
            member,
            false,
            member
              .getText(sourceFile)
              .split(/\r?\n/u)[0]
              ?.replace(/\s*\{.*$/u, "")
              .trim() ?? member.name.text,
          );
        }
      }
    } else if (ts.isInterfaceDeclaration(node)) {
      pushSymbol(
        "interface",
        node.name.text,
        node,
        isExported,
        `interface ${node.name.text}`,
      );
    } else if (ts.isTypeAliasDeclaration(node)) {
      pushSymbol(
        "type",
        node.name.text,
        node,
        isExported,
        `type ${node.name.text}`,
      );
    } else if (ts.isEnumDeclaration(node)) {
      pushSymbol(
        "const",
        node.name.text,
        node,
        isExported,
        `enum ${node.name.text}`,
      );
    } else if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        pushSymbol(
          "const",
          decl.name.text,
          decl,
          isExported,
          decl.getText(sourceFile).split(/\r?\n/u)[0]?.trim() ?? decl.name.text,
        );
      }
    } else if (
      ts.isExportAssignment(node) &&
      ts.isIdentifier(node.expression)
    ) {
      exportNames.add(node.expression.text);
    }

    ts.forEachChild(node, (child) => visit(child, false));
  };

  visit(sourceFile, false);
  exports.push(...[...exportNames].sort());
  return { path: rel, language, fingerprint, symbols, imports, exports };
}

function hasExportModifier(node: ts.Node): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(mods?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword));
}

function extractPythonFile(
  root: string,
  rel: string,
  source: string,
  fingerprint: FileFingerprint,
): FileSymbolRecord {
  const lines = source.split(/\r?\n/u);
  const symbols: CodeSymbol[] = [];
  const imports: ImportRecord[] = [];
  const exports: string[] = [];
  let currentClass: string | null = null;
  let classIndent = -1;

  const resolvePythonModule = (spec: string): string | undefined => {
    if (spec.startsWith(".")) {
      const dots = /^\.+/u.exec(spec)?.[0]?.length ?? 0;
      const rest = spec.slice(dots).replace(/\./gu, "/");
      let base = dirname(rel);
      for (let i = 1; i < dots; i += 1) base = dirname(base);
      const candidate = rest ? normalizeRel(join(base, rest)) : normalizeRel(base);
      if (existsSync(join(root, `${candidate}.py`))) return `${candidate}.py`;
      if (existsSync(join(root, candidate, "__init__.py"))) {
        return normalizeRel(join(candidate, "__init__.py"));
      }
      return undefined;
    }
    const asPath = spec.replace(/\./gu, "/");
    if (existsSync(join(root, `${asPath}.py`))) return `${asPath}.py`;
    if (existsSync(join(root, asPath, "__init__.py"))) {
      return normalizeRel(join(asPath, "__init__.py"));
    }
    // Sibling relative to current file directory.
    const sibling = normalizeRel(join(dirname(rel), asPath));
    if (existsSync(join(root, `${sibling}.py`))) return `${sibling}.py`;
    return undefined;
  };

  lines.forEach((raw, index) => {
    const line = index + 1;
    const indent = raw.match(/^\s*/u)?.[0]?.length ?? 0;
    const text = raw.trim();
    if (!text || text.startsWith("#")) return;

    if (currentClass !== null && indent <= classIndent && !text.startsWith("@")) {
      currentClass = null;
      classIndent = -1;
    }

    const fromImport = /^from\s+(\S+)\s+import\s+/u.exec(text);
    if (fromImport && fromImport[1]) {
      const specifier = fromImport[1];
      const record: ImportRecord = { specifier };
      const resolved = resolvePythonModule(specifier);
      if (resolved) record.resolvedPath = resolved;
      imports.push(record);
      return;
    }
    const plainImport = /^import\s+([A-Za-z_][\w.]*)/u.exec(text);
    if (plainImport && plainImport[1]) {
      const specifier = plainImport[1];
      const record: ImportRecord = { specifier };
      const resolved = resolvePythonModule(specifier);
      if (resolved) record.resolvedPath = resolved;
      imports.push(record);
      return;
    }

    const classMatch = /^class\s+([A-Za-z_]\w*)/u.exec(text);
    if (classMatch && classMatch[1]) {
      const name = classMatch[1];
      const exported = !name.startsWith("_");
      const doc = precedingDoc(lines, index);
      const symbol: CodeSymbol = {
        kind: "class",
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/:\s*$/u, ""),
        path: rel,
        language: "python",
      };
      if (doc) symbol.docComment = doc;
      symbols.push(symbol);
      if (exported) exports.push(name);
      currentClass = name;
      classIndent = indent;
      return;
    }

    const defMatch =
      /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(.*\)\s*(?:->\s*[^:]+)?:/u.exec(text);
    if (defMatch && defMatch[1]) {
      const name = defMatch[1];
      const insideClass = currentClass !== null && indent > classIndent;
      const kind: SymbolKind = insideClass ? "method" : "function";
      const exported = !insideClass && !name.startsWith("_");
      const doc = precedingDoc(lines, index);
      const symbol: CodeSymbol = {
        kind,
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/:\s*$/u, ""),
        path: rel,
        language: "python",
      };
      if (doc) symbol.docComment = doc;
      symbols.push(symbol);
      if (exported) exports.push(name);
      return;
    }

    const constMatch = /^([A-Z][A-Z0-9_]+)\s*(?::[^=]+)?=/u.exec(text);
    if (constMatch && constMatch[1] && indent === 0) {
      const name = constMatch[1];
      symbols.push({
        kind: "const",
        name,
        exported: true,
        startLine: line,
        endLine: line,
        signature: text,
        path: rel,
        language: "python",
      });
      exports.push(name);
    }
  });

  return {
    path: rel,
    language: "python",
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}

function precedingDoc(lines: string[], index: number): string | undefined {
  const chunks: string[] = [];
  let i = index - 1;
  while (i >= 0) {
    const t = lines[i]?.trim() ?? "";
    if (!t) {
      i -= 1;
      continue;
    }
    if (t.startsWith("#")) {
      chunks.unshift(t);
      i -= 1;
      continue;
    }
    if (t.startsWith('"""') || t.startsWith("'''")) {
      chunks.unshift(t);
    }
    break;
  }
  // Docstring immediately after def/class is handled loosely: look ahead.
  const next = lines[index + 1]?.trim() ?? "";
  if (next.startsWith('"""') || next.startsWith("'''")) {
    return next;
  }
  return chunks.length > 0 ? chunks.join("\n") : undefined;
}

function extractGoFile(
  root: string,
  rel: string,
  source: string,
  fingerprint: FileFingerprint,
): FileSymbolRecord {
  const lines = source.split(/\r?\n/u);
  const symbols: CodeSymbol[] = [];
  const imports: ImportRecord[] = [];
  const exports: string[] = [];
  let inImportBlock = false;

  lines.forEach((raw, index) => {
    const line = index + 1;
    const text = raw.trim();
    if (!text || text.startsWith("//")) return;

    if (text === "import (") {
      inImportBlock = true;
      return;
    }
    if (inImportBlock) {
      if (text === ")") {
        inImportBlock = false;
        return;
      }
      const m = /"([^"]+)"/u.exec(text);
      if (m && m[1]) {
        const specifier = m[1];
        const record: ImportRecord = { specifier };
        // Local module path heuristic: last path segment as sibling folder.
        const localName = specifier.split("/").pop();
        if (localName) {
          const candidate = resolveSpecifier(root, rel, `./${localName}`);
          if (candidate) record.resolvedPath = candidate;
          else if (existsSync(join(root, `${localName}.go`))) {
            record.resolvedPath = `${localName}.go`;
          } else if (existsSync(join(dirname(join(root, rel)), `${localName}.go`))) {
            record.resolvedPath = normalizeRel(
              join(dirname(rel), `${localName}.go`),
            );
          }
        }
        imports.push(record);
      }
      return;
    }

    const singleImport = /^import\s+(?:\w+\s+)?"([^"]+)"/u.exec(text);
    if (singleImport && singleImport[1]) {
      imports.push({ specifier: singleImport[1] });
      return;
    }

    const fn = /^func\s+(?:\(([^)]*)\)\s*)?([A-Za-z_]\w*)\s*\(/u.exec(text);
    if (fn && fn[2]) {
      const name = fn[2];
      const receiver = fn[1];
      const exported = /^[A-Z]/u.test(name);
      const kind: SymbolKind = receiver ? "method" : "function";
      symbols.push({
        kind,
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "go",
      });
      if (exported) exports.push(name);
      return;
    }

    const typeMatch = /^type\s+([A-Za-z_]\w*)\s+(struct|interface|\S+)/u.exec(
      text,
    );
    if (typeMatch && typeMatch[1]) {
      const name = typeMatch[1];
      const exported = /^[A-Z]/u.test(name);
      let kind: SymbolKind = "type";
      if (typeMatch[2] === "struct") kind = "struct";
      else if (typeMatch[2] === "interface") kind = "interface";
      symbols.push({
        kind,
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "go",
      });
      if (exported) exports.push(name);
      return;
    }

    const constMatch = /^(?:const|var)\s+([A-Za-z_]\w*)/u.exec(text);
    if (constMatch && constMatch[1]) {
      const name = constMatch[1];
      const exported = /^[A-Z]/u.test(name);
      symbols.push({
        kind: "const",
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text,
        path: rel,
        language: "go",
      });
      if (exported) exports.push(name);
    }
  });

  return {
    path: rel,
    language: "go",
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}

function extractRustFile(
  root: string,
  rel: string,
  source: string,
  fingerprint: FileFingerprint,
): FileSymbolRecord {
  const lines = source.split(/\r?\n/u);
  const symbols: CodeSymbol[] = [];
  const imports: ImportRecord[] = [];
  const exports: string[] = [];

  lines.forEach((raw, index) => {
    const line = index + 1;
    const text = raw.trim();
    if (!text || text.startsWith("//")) return;

    const useMatch = /^use\s+([^;]+);/u.exec(text);
    if (useMatch && useMatch[1]) {
      const specifier = useMatch[1].trim();
      const record: ImportRecord = { specifier };
      // crate::mod / super::mod / self::mod → try local file
      const localMod =
        /^(?:crate|super|self)::([A-Za-z_][\w:]*)/u.exec(specifier)?.[1] ??
        (/^([A-Za-z_]\w*)::/u.exec(specifier)?.[1] ?? undefined);
      if (localMod) {
        const modName = localMod.split("::")[0];
        if (modName) {
          const candidates = [
            join(dirname(rel), `${modName}.rs`),
            join(dirname(rel), modName, "mod.rs"),
            `${modName}.rs`,
          ];
          for (const candidate of candidates) {
            if (existsSync(join(root, candidate))) {
              record.resolvedPath = normalizeRel(candidate);
              break;
            }
          }
        }
      }
      imports.push(record);
      return;
    }

    const modMatch = /^(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/u.exec(
      text,
    );
    if (modMatch && modMatch[1]) {
      const name = modMatch[1];
      const candidate = join(dirname(rel), `${name}.rs`);
      const record: ImportRecord = { specifier: `mod ${name}` };
      if (existsSync(join(root, candidate))) {
        record.resolvedPath = normalizeRel(candidate);
      } else {
        const nested = join(dirname(rel), name, "mod.rs");
        if (existsSync(join(root, nested))) {
          record.resolvedPath = normalizeRel(nested);
        }
      }
      imports.push(record);
    }

    const pub = /^pub(?:\([^)]*\))?\s+/u.test(text);
    const decl =
      /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(fn|struct|enum|trait|type|const|static)\s+([A-Za-z_]\w*)/u.exec(
        text,
      );
    if (decl && decl[1] && decl[2]) {
      const rawKind = decl[1];
      const name = decl[2];
      let kind: SymbolKind = "const";
      if (rawKind === "fn") kind = "function";
      else if (rawKind === "struct") kind = "struct";
      else if (rawKind === "trait") kind = "trait";
      else if (rawKind === "enum" || rawKind === "type") kind = "type";
      else if (rawKind === "const" || rawKind === "static") kind = "const";
      symbols.push({
        kind,
        name,
        exported: pub,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{.*$/u, "").replace(/;$/u, ""),
        path: rel,
        language: "rust",
      });
      if (pub) exports.push(name);
      return;
    }

    const implMethod =
      /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/u.exec(
        raw,
      );
    if (implMethod && implMethod[1] && /^\s+/u.test(raw)) {
      symbols.push({
        kind: "method",
        name: implMethod[1],
        exported: /^\s*pub/u.test(raw),
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{.*$/u, ""),
        path: rel,
        language: "rust",
      });
    }
  });

  return {
    path: rel,
    language: "rust",
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}
