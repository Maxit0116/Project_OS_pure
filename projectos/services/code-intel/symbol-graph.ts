/**
 * Multi-language incremental symbol & dependency graph.
 *
 * TypeScript/JavaScript use the TypeScript compiler API. Python, Go, Rust,
 * Java, C, C++, C#, PHP, and Swift use deterministic structural extractors,
 * with an optional TreeSitterAdapter plugin slot for external grammar packs.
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

import {
  ALL_SOURCE_EXTENSIONS,
  languageForSourcePath,
} from "./language-registry.js";
import {
  loadMonorepoAliasIndex,
  resolveMonorepoAlias,
  type MonorepoAliasIndex,
} from "./monorepo-path-aliases.js";
import type {
  CodeSymbol,
  FileFingerprint,
  FileSymbolRecord,
  ImportRecord,
  RankedImpactOptions,
  RankedImpactedFile,
  SupportedLanguage,
  SymbolGraphIndexStats,
  SymbolKind,
  SymbolReference,
  SymbolRelationEdge,
  TreeSitterAdapter,
} from "./types.js";

const SOURCE_EXTENSIONS = ALL_SOURCE_EXTENSIONS;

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
  "bin",
  "obj",
  ".gradle",
  ".idea",
  ".jdtls-workspace",
  "Pods",
  ".build",
  "DerivedData",
  "vendor/bundle",
]);

const TS_LIKE = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

/** Process-wide alias cache keyed by absolute workspace root. */
const ALIAS_INDEX_CACHE = new Map<string, MonorepoAliasIndex>();

function aliasIndexForRoot(root: string): MonorepoAliasIndex {
  const key = resolve(root);
  const cached = ALIAS_INDEX_CACHE.get(key);
  if (cached) return cached;
  const loaded = loadMonorepoAliasIndex(key);
  ALIAS_INDEX_CACHE.set(key, loaded);
  return loaded;
}

/** Test helper: drop cached alias indexes (forces reload on next resolve). */
export function clearMonorepoAliasCache(): void {
  ALIAS_INDEX_CACHE.clear();
}

export interface SymbolGraphOptions {
  root: string;
  treeSitterAdapter?: TreeSitterAdapter;
  /** Extra path prefixes (repo-relative) to skip while walking. */
  skipPrefixes?: string[];
}

/** Serializable SymbolGraph payload used by IncrementalSymbolCache. */
export interface SymbolGraphSnapshot {
  version: 1;
  files: FileSymbolRecord[];
  /** Optional inlined sources; when omitted, hydrate reloads from disk. */
  sources?: Record<string, string>;
}

export class SymbolGraph {
  readonly root: string;
  private readonly files = new Map<string, FileSymbolRecord>();
  /** In-memory source cache so edge rebuilds avoid disk I/O on hot paths. */
  private readonly sources = new Map<string, string>();
  private readonly dependencies = new Map<string, Set<string>>();
  private readonly importers = new Map<string, Set<string>>();
  private readonly definitions = new Map<string, CodeSymbol[]>();
  private readonly references = new Map<string, SymbolReference[]>();
  private readonly relations: SymbolRelationEdge[] = [];
  private readonly reexports = new Map<string, Set<string>>();
  private readonly reexportedBy = new Map<string, Set<string>>();
  private treeSitterAdapter: TreeSitterAdapter | undefined;
  private readonly skipPrefixes: string[];
  /** Lazily loaded tsconfig / go.mod / Cargo.toml alias index. */
  private aliasIndex: MonorepoAliasIndex | null = null;

  constructor(options: SymbolGraphOptions) {
    this.root = resolve(options.root);
    this.treeSitterAdapter = options.treeSitterAdapter;
    this.skipPrefixes = (options.skipPrefixes ?? []).map(normalizeRel);
  }

  /** Force-refresh monorepo alias maps (tsconfig paths, go.mod, Cargo.toml). */
  refreshAliasIndex(): MonorepoAliasIndex {
    ALIAS_INDEX_CACHE.delete(this.root);
    this.aliasIndex = loadMonorepoAliasIndex(this.root);
    ALIAS_INDEX_CACHE.set(this.root, this.aliasIndex);
    return this.aliasIndex;
  }

  getAliasIndex(): MonorepoAliasIndex {
    if (!this.aliasIndex) {
      this.aliasIndex = aliasIndexForRoot(this.root);
    }
    return this.aliasIndex;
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

  /** Modules this file star-/named-re-exports. */
  getReexports(path: string): string[] {
    const key = normalizeRel(path);
    return [...(this.reexports.get(key) ?? [])].sort();
  }

  /** Modules that re-export this file (barrels). */
  getReexportedBy(path: string): string[] {
    const key = normalizeRel(path);
    return [...(this.reexportedBy.get(key) ?? [])].sort();
  }

  getRelationEdges(filterPath?: string): SymbolRelationEdge[] {
    const key = filterPath ? normalizeRel(filterPath) : undefined;
    const edges = key
      ? this.relations.filter(
          (edge) => edge.fromPath === key || edge.toPath === key,
        )
      : [...this.relations];
    return edges.sort((a, b) => {
      const left = `${a.fromPath}:${a.fromName}:${a.kind}:${a.toName}:${a.toPath ?? ""}`;
      const right = `${b.fromPath}:${b.fromName}:${b.kind}:${b.toName}:${b.toPath ?? ""}`;
      return left < right ? -1 : left > right ? 1 : 0;
    });
  }

  findSymbolDefinitions(name: string): CodeSymbol[] {
    return [...(this.definitions.get(name) ?? [])];
  }

  findSymbolReferences(name: string): SymbolReference[] {
    return [...(this.references.get(name) ?? [])];
  }

  /**
   * Export file records (+ optional sources) for persistent incremental cache.
   * Structural edges / references are rebuilt on hydrate, so they are omitted.
   */
  exportSnapshot(options: { includeSources?: boolean } = {}): SymbolGraphSnapshot {
    const files = this.listFiles();
    const snapshot: SymbolGraphSnapshot = { version: 1, files };
    if (options.includeSources) {
      const sources: Record<string, string> = {};
      for (const record of files) {
        const source = this.sources.get(record.path);
        if (source !== undefined) sources[record.path] = source;
      }
      snapshot.sources = sources;
    }
    return snapshot;
  }

  /**
   * Restore file records from a snapshot without re-parsing clean files.
   * Sources are taken from the snapshot when present, otherwise loaded from
   * disk. Structural edges and references are fully rebuilt.
   */
  hydrateSnapshot(snapshot: SymbolGraphSnapshot): void {
    this.files.clear();
    this.sources.clear();
    this.dependencies.clear();
    this.importers.clear();
    this.definitions.clear();
    this.references.clear();
    this.relations.length = 0;
    this.reexports.clear();
    this.reexportedBy.clear();

    const records = Array.isArray(snapshot.files) ? snapshot.files : [];
    for (const record of records) {
      const path = normalizeRel(record.path);
      const normalized: FileSymbolRecord = {
        ...record,
        path,
        symbols: (record.symbols ?? []).map((symbol) => ({
          ...symbol,
          path,
        })),
        imports: record.imports ?? [],
        exports: record.exports ?? [],
      };
      this.files.set(path, normalized);
      const inlined = snapshot.sources?.[path] ?? snapshot.sources?.[record.path];
      if (typeof inlined === "string") {
        this.sources.set(path, inlined);
        continue;
      }
      try {
        const abs = join(this.root, path);
        if (existsSync(abs) && statSync(abs).isFile()) {
          this.sources.set(path, readFileSync(abs, "utf8"));
        }
      } catch {
        // Leave source empty; reference rebuild will skip this file.
      }
    }

    this.rebuildStructuralEdges();
    this.rebuildReferences();
  }

  /**
   * Incremental re-index of specifically changed paths using the
   * `(mtimeMs, sha256)` fingerprint cache. Designed for 1–3 file edits in
   * large repos — structural edges rebuild from memory and reference scanning
   * is limited to the changed files + their 1-hop neighbors.
   */
  updateFiles(changedPaths: string[]): SymbolGraphIndexStats {
    const stats: SymbolGraphIndexStats = {
      scanned: 0,
      indexed: 0,
      skippedUnchanged: 0,
      pruned: 0,
      errors: 0,
    };
    const targets = changedPaths.map(normalizeRel);
    const touched = new Set<string>();

    for (const rel of targets) {
      stats.scanned += 1;
      try {
        const abs = join(this.root, rel);
        if (!existsSync(abs) || !statSync(abs).isFile()) {
          if (this.files.has(rel)) {
            this.removeFile(rel);
            stats.pruned += 1;
            touched.add(rel);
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
        this.upsertFile(record, source);
        stats.indexed += 1;
        touched.add(rel);
      } catch {
        stats.errors += 1;
      }
    }

    if (touched.size === 0 && stats.pruned === 0) {
      return stats;
    }

    // Neighbors whose reference rows may mention symbols from touched files.
    const referenceFocus = new Set<string>(touched);
    for (const rel of touched) {
      for (const dep of this.dependencies.get(rel) ?? []) referenceFocus.add(dep);
      for (const importer of this.importers.get(rel) ?? []) {
        referenceFocus.add(importer);
      }
      for (const reex of this.reexports.get(rel) ?? []) referenceFocus.add(reex);
      for (const barrel of this.reexportedBy.get(rel) ?? []) {
        referenceFocus.add(barrel);
      }
    }
    // Structural maps must refresh before we expand neighbors from the new graph.
    this.rebuildStructuralEdges();
    for (const rel of touched) {
      for (const dep of this.dependencies.get(rel) ?? []) referenceFocus.add(dep);
      for (const importer of this.importers.get(rel) ?? []) {
        referenceFocus.add(importer);
      }
      for (const reex of this.reexports.get(rel) ?? []) referenceFocus.add(reex);
      for (const barrel of this.reexportedBy.get(rel) ?? []) {
        referenceFocus.add(barrel);
      }
    }
    this.rebuildReferences(referenceFocus);
    return stats;
  }

  /**
   * Rank callers/callees/type-related/re-export neighbors of `targetFile` by
   * call-graph distance, stopping at `maxFiles` / `maxTokens`.
   */
  getRankedImpactedFiles(
    targetFile: string,
    options: RankedImpactOptions = {},
  ): RankedImpactedFile[] {
    const target = normalizeRel(targetFile);
    const maxFiles = Math.max(1, options.maxFiles ?? 12);
    const maxTokens = Math.max(1, options.maxTokens ?? 800);

    if (!this.files.has(target) && !this.sources.has(target)) {
      // Best-effort: try indexing just this path if it exists on disk.
      this.updateFiles([target]);
    }
    if (!this.files.has(target)) return [];

    type QueueItem = {
      path: string;
      distance: number;
      role: RankedImpactedFile["role"];
      reason: string;
    };

    const best = new Map<
      string,
      { distance: number; role: RankedImpactedFile["role"]; reasons: string[] }
    >();
    const queue: QueueItem[] = [
      { path: target, distance: 0, role: "self", reason: "target" },
    ];

    while (queue.length > 0) {
      const item = queue.shift()!;
      const existing = best.get(item.path);
      if (existing && existing.distance < item.distance) continue;
      if (existing && existing.distance === item.distance) {
        if (!existing.reasons.includes(item.reason)) {
          existing.reasons.push(item.reason);
        }
        // Prefer more specific roles when distance ties.
        if (rolePriority(item.role) < rolePriority(existing.role)) {
          existing.role = item.role;
        }
        continue;
      }
      best.set(item.path, {
        distance: item.distance,
        role: item.role,
        reasons: [item.reason],
      });

      if (item.distance >= 4) continue;

      for (const dep of this.dependencies.get(item.path) ?? []) {
        queue.push({
          path: dep,
          distance: item.distance + 1,
          role: "callee",
          reason: `imports:${item.path}`,
        });
      }
      for (const importer of this.importers.get(item.path) ?? []) {
        queue.push({
          path: importer,
          distance: item.distance + 1,
          role: "caller",
          reason: `imported-by:${item.path}`,
        });
      }
      for (const reex of this.reexports.get(item.path) ?? []) {
        queue.push({
          path: reex,
          distance: item.distance + 1,
          role: "reexport",
          reason: `reexports:${item.path}`,
        });
      }
      for (const barrel of this.reexportedBy.get(item.path) ?? []) {
        queue.push({
          path: barrel,
          distance: item.distance + 1,
          role: "reexport",
          reason: `reexported-by:${item.path}`,
        });
      }
      for (const edge of this.relations) {
        if (edge.fromPath === item.path && edge.toPath) {
          queue.push({
            path: edge.toPath,
            distance: item.distance + 1,
            role: "type",
            reason: `${edge.kind}:${edge.fromName}->${edge.toName}`,
          });
        }
        if (edge.toPath === item.path) {
          queue.push({
            path: edge.fromPath,
            distance: item.distance + 1,
            role: "type",
            reason: `${edge.kind}:${edge.fromName}->${edge.toName}`,
          });
        }
      }
    }

    const ranked = [...best.entries()]
      .map(([path, meta]) => {
        const source = this.sources.get(path) ?? "";
        const tokenEstimate = estimateSourceTokens(source);
        return {
          path,
          distance: meta.distance,
          role: meta.role,
          tokenEstimate,
          reasons: meta.reasons.sort(),
        } satisfies RankedImpactedFile;
      })
      .sort((a, b) => {
        if (a.distance !== b.distance) return a.distance - b.distance;
        if (rolePriority(a.role) !== rolePriority(b.role)) {
          return rolePriority(a.role) - rolePriority(b.role);
        }
        return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
      });

    const out: RankedImpactedFile[] = [];
    let usedTokens = 0;
    for (const item of ranked) {
      if (out.length >= maxFiles) break;
      if (out.length > 0 && usedTokens + item.tokenEstimate > maxTokens) break;
      out.push(item);
      usedTokens += item.tokenEstimate;
    }
    return out;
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
        this.upsertFile(record, source);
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

    this.rebuildStructuralEdges();
    this.rebuildReferences();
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
    if (language === "java") {
      return extractJavaFile(this.root, rel, source, fingerprint);
    }
    if (language === "cpp") {
      return extractCppFile(this.root, rel, source, fingerprint);
    }
    if (language === "c") {
      return extractCFile(this.root, rel, source, fingerprint);
    }
    if (language === "csharp") {
      return extractCSharpFile(this.root, rel, source, fingerprint);
    }
    if (language === "php") {
      return extractPhpFile(this.root, rel, source, fingerprint);
    }
    if (language === "swift") {
      return extractSwiftFile(this.root, rel, source, fingerprint);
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

  private upsertFile(record: FileSymbolRecord, source: string): void {
    this.files.set(record.path, record);
    this.sources.set(record.path, source);
  }

  private removeFile(rel: string): void {
    const key = normalizeRel(rel);
    this.files.delete(key);
    this.sources.delete(key);
  }

  private rebuildStructuralEdges(): void {
    this.dependencies.clear();
    this.importers.clear();
    this.definitions.clear();
    this.relations.length = 0;
    this.reexports.clear();
    this.reexportedBy.clear();

    // Preserve non-definition references from prior scans; definition rows are
    // rebuilt below and non-defs are refreshed by rebuildReferences.
    for (const [name, refs] of this.references) {
      this.references.set(
        name,
        refs.filter((ref) => !ref.isDefinition),
      );
    }

    for (const record of this.files.values()) {
      const deps = new Set<string>();
      const reex = new Set<string>();
      for (const edge of record.imports) {
        if (!edge.resolvedPath) continue;
        deps.add(edge.resolvedPath);
        let importers = this.importers.get(edge.resolvedPath);
        if (!importers) {
          importers = new Set();
          this.importers.set(edge.resolvedPath, importers);
        }
        importers.add(record.path);

        if (edge.isReexport) {
          reex.add(edge.resolvedPath);
          let barrels = this.reexportedBy.get(edge.resolvedPath);
          if (!barrels) {
            barrels = new Set();
            this.reexportedBy.set(edge.resolvedPath, barrels);
          }
          barrels.add(record.path);

          if (edge.isStarExport || (edge.exportedNames?.length ?? 0) > 0) {
            this.relations.push({
              fromPath: record.path,
              fromName: edge.isStarExport
                ? "*"
                : (edge.exportedNames ?? []).join(","),
              toName: edge.isStarExport
                ? "*"
                : (edge.exportedNames ?? []).join(","),
              toPath: edge.resolvedPath,
              kind: "reexport",
            });
          }
        }
      }
      this.dependencies.set(record.path, deps);
      if (reex.size > 0) this.reexports.set(record.path, reex);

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

    for (const record of this.files.values()) {
      for (const symbol of record.symbols) {
        for (const base of symbol.extendsNames ?? []) {
          const target = this.definitions.get(base)?.[0];
          this.relations.push({
            fromPath: record.path,
            fromName: symbol.name,
            toName: base,
            ...(target ? { toPath: target.path } : {}),
            kind: "extends",
          });
        }
        for (const iface of symbol.implementsNames ?? []) {
          const target = this.definitions.get(iface)?.[0];
          this.relations.push({
            fromPath: record.path,
            fromName: symbol.name,
            toName: iface,
            ...(target ? { toPath: target.path } : {}),
            kind: "implements",
          });
        }
      }
    }
  }

  private rebuildReferences(limitToPaths?: Set<string>): void {
    // Drop stale non-definition refs for files we are about to rescan (or all).
    for (const [name, refs] of this.references) {
      this.references.set(
        name,
        refs.filter(
          (ref) =>
            ref.isDefinition ||
            (limitToPaths ? !limitToPaths.has(ref.path) : false),
        ),
      );
    }
    // Clear prior type_ref edges for rescanned files; structural kinds remain.
    if (limitToPaths) {
      for (let i = this.relations.length - 1; i >= 0; i -= 1) {
        const edge = this.relations[i]!;
        if (edge.kind === "type_ref" && limitToPaths.has(edge.fromPath)) {
          this.relations.splice(i, 1);
        }
      }
    } else {
      for (let i = this.relations.length - 1; i >= 0; i -= 1) {
        if (this.relations[i]!.kind === "type_ref") this.relations.splice(i, 1);
      }
    }

    for (const record of this.files.values()) {
      if (limitToPaths && !limitToPaths.has(record.path)) continue;
      const source = this.sources.get(record.path) ?? "";
      if (!source) continue;
      const lines = source.split(/\r?\n/u);
      const depFiles = new Set<string>([
        ...(this.dependencies.get(record.path) ?? []),
      ]);
      for (const dep of [...depFiles]) {
        for (const nested of this.reexports.get(dep) ?? []) {
          depFiles.add(nested);
        }
      }
      for (const dep of depFiles) {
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

          if (
            symbol.kind === "interface" ||
            symbol.kind === "type" ||
            symbol.kind === "class" ||
            symbol.kind === "trait" ||
            symbol.kind === "struct"
          ) {
            const already = this.relations.some(
              (edge) =>
                edge.kind === "type_ref" &&
                edge.fromPath === record.path &&
                edge.toName === symbol.name &&
                edge.toPath === dep,
            );
            if (!already) {
              this.relations.push({
                fromPath: record.path,
                fromName: symbol.name,
                toName: symbol.name,
                toPath: dep,
                kind: "type_ref",
              });
            }
          }
        }
      }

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

function rolePriority(role: RankedImpactedFile["role"]): number {
  switch (role) {
    case "self":
      return 0;
    case "caller":
      return 1;
    case "callee":
      return 2;
    case "reexport":
      return 3;
    case "type":
      return 4;
    default:
      return 9;
  }
}

function estimateSourceTokens(text: string): number {
  if (!text) return 1;
  const parts = text.trim().split(/[\s/\\.,;:!?()[\]{}"'`]+/u).filter(Boolean);
  return Math.max(1, parts.length);
}

export function languageForPath(path: string): SupportedLanguage {
  return languageForSourcePath(path);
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
  aliasIndex?: MonorepoAliasIndex | null,
): ImportRecord {
  const resolved = resolveSpecifier(root, fromRel, item.specifier, aliasIndex);
  const out: ImportRecord = { specifier: item.specifier };
  if (resolved) out.resolvedPath = resolved;
  if (item.isReexport) out.isReexport = true;
  if (item.isStarExport) out.isStarExport = true;
  if (item.exportedNames && item.exportedNames.length > 0) {
    out.exportedNames = [...item.exportedNames];
  }
  return out;
}

function resolveGoImport(
  root: string,
  fromRel: string,
  specifier: string,
): ImportRecord {
  const record: ImportRecord = { specifier };
  // Prefer go.mod module-root resolution for in-repo packages.
  const aliased = resolveSpecifier(root, fromRel, specifier);
  if (aliased) {
    record.resolvedPath = aliased;
    return record;
  }
  // Local module path heuristic: last path segment as sibling folder.
  const localName = specifier.split("/").pop();
  if (localName) {
    const candidate = resolveSpecifier(root, fromRel, `./${localName}`);
    if (candidate) record.resolvedPath = candidate;
    else if (existsSync(join(root, `${localName}.go`))) {
      record.resolvedPath = `${localName}.go`;
    } else if (existsSync(join(dirname(join(root, fromRel)), `${localName}.go`))) {
      record.resolvedPath = normalizeRel(join(dirname(fromRel), `${localName}.go`));
    }
  }
  return record;
}

function resolveSpecifier(
  root: string,
  fromRel: string,
  specifier: string,
  aliasIndex?: MonorepoAliasIndex | null,
): string | undefined {
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
    // Monorepo aliases: tsconfig paths, go.mod module path, Cargo package name.
    return resolveMonorepoAlias(
      aliasIndex ?? aliasIndexForRoot(root),
      specifier,
      fromRel,
    );
  }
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
    `${candidate}.java`,
    `${candidate}.cpp`,
    `${candidate}.cc`,
    `${candidate}.cxx`,
    `${candidate}.c`,
    `${candidate}.h`,
    `${candidate}.hpp`,
    `${candidate}.hh`,
    `${candidate}.hxx`,
    `${candidate}.cs`,
    `${candidate}.php`,
    `${candidate}.swift`,
    join(candidate, "index.ts"),
    join(candidate, "index.tsx"),
    join(candidate, "index.js"),
    join(candidate, "index.py"),
    join(candidate, "mod.rs"),
    join(candidate, "lib.rs"),
    join(candidate, "index.php"),
    join(candidate, "main.swift"),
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
    heritage?: { extendsNames?: string[]; implementsNames?: string[] },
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
    if (heritage?.extendsNames && heritage.extendsNames.length > 0) {
      symbol.extendsNames = heritage.extendsNames;
    }
    if (heritage?.implementsNames && heritage.implementsNames.length > 0) {
      symbol.implementsNames = heritage.implementsNames;
    }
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
      const specifier = node.moduleSpecifier.text;
      if (!node.exportClause) {
        // export * from "./mod"
        imports.push(
          resolveImportRecord(root, rel, {
            specifier,
            isReexport: true,
            isStarExport: true,
          }),
        );
      } else if (ts.isNamedExports(node.exportClause)) {
        const exported = node.exportClause.elements.map((el) => el.name.text);
        for (const name of exported) exportNames.add(name);
        imports.push(
          resolveImportRecord(root, rel, {
            specifier,
            isReexport: true,
            exportedNames: exported,
          }),
        );
      } else {
        imports.push(
          resolveImportRecord(root, rel, {
            specifier,
            isReexport: true,
          }),
        );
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
      const heritage = collectTsHeritage(node);
      pushSymbol(
        "class",
        node.name.text,
        node,
        isExported,
        `class ${node.name.text}`,
        heritage,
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
      const heritage = collectTsHeritage(node);
      pushSymbol(
        "interface",
        node.name.text,
        node,
        isExported,
        `interface ${node.name.text}`,
        heritage,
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

function collectTsHeritage(
  node: ts.ClassDeclaration | ts.InterfaceDeclaration,
): { extendsNames?: string[]; implementsNames?: string[] } {
  const extendsNames: string[] = [];
  const implementsNames: string[] = [];
  for (const clause of node.heritageClauses ?? []) {
    for (const type of clause.types) {
      const name = heritageTypeName(type.expression);
      if (!name) continue;
      if (clause.token === ts.SyntaxKind.ExtendsKeyword) extendsNames.push(name);
      else if (clause.token === ts.SyntaxKind.ImplementsKeyword) {
        implementsNames.push(name);
      }
    }
  }
  return {
    ...(extendsNames.length > 0 ? { extendsNames } : {}),
    ...(implementsNames.length > 0 ? { implementsNames } : {}),
  };
}

function heritageTypeName(expression: ts.LeftHandSideExpression): string | undefined {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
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

    const classMatch = /^class\s+([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?/u.exec(text);
    if (classMatch && classMatch[1]) {
      const name = classMatch[1];
      const exported = !name.startsWith("_");
      const doc = precedingDoc(lines, index);
      const bases = (classMatch[2] ?? "")
        .split(",")
        .map((part) => part.trim())
        .map((part) => part.split(".")[0]?.trim() ?? "")
        .filter((part) => part.length > 0 && part !== "object");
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
      if (bases.length > 0) symbol.extendsNames = bases;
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
        imports.push(resolveGoImport(root, rel, m[1]));
      }
      return;
    }

    const singleImport = /^import\s+(?:\w+\s+)?"([^"]+)"/u.exec(text);
    if (singleImport && singleImport[1]) {
      imports.push(resolveGoImport(root, rel, singleImport[1]));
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
      // Embedded types on the same line: `type Foo struct { Bar }` / interface embeds.
      const embedMatch = /\{\s*([A-Za-z_][\w.]*)\s*\}/u.exec(text);
      const embeds = embedMatch?.[1]
        ? [embedMatch[1].split(".")[0]!].filter(Boolean)
        : [];
      const symbol: CodeSymbol = {
        kind,
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "go",
      };
      if (embeds.length > 0) {
        if (kind === "interface") symbol.extendsNames = embeds;
        else symbol.implementsNames = embeds;
      }
      symbols.push(symbol);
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
      // Prefer Cargo.toml package-root resolution, then local crate/super/self.
      const aliased = resolveSpecifier(root, rel, specifier);
      if (aliased) {
        record.resolvedPath = aliased;
      } else {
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

    const implTrait =
      /^impl(?:\s*<[^>]*>)?\s+([A-Za-z_][\w:]*)\s+for\s+([A-Za-z_][\w:]*)/u.exec(
        text,
      );
    if (implTrait && implTrait[1] && implTrait[2]) {
      const traitName = implTrait[1].split("::").pop()!;
      const typeName = implTrait[2].split("::").pop()!;
      symbols.push({
        kind: "trait",
        name: typeName,
        exported: false,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{.*$/u, ""),
        path: rel,
        language: "rust",
        implementsNames: [traitName],
      });
      return;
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

/** Bounded workspace walk to resolve `Foo.java` / `Foo.cs` style imports. */
function findSourceByBasename(
  root: string,
  fileName: string,
  maxFiles = 2_500,
): string | undefined {
  const stack = [root];
  let scanned = 0;
  while (stack.length > 0 && scanned < maxFiles) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === "." || entry.name === "..") continue;
      if (SKIP_DIR_NAMES.has(entry.name)) continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(abs);
        continue;
      }
      scanned += 1;
      if (entry.name === fileName) {
        return normalizeRel(relative(root, abs));
      }
      if (scanned >= maxFiles) break;
    }
  }
  return undefined;
}

function extractJavaFile(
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
    if (!text || text.startsWith("//") || text.startsWith("*") || text.startsWith("/*")) {
      return;
    }

    const importMatch = /^import\s+(?:static\s+)?([A-Za-z_][\w.]*)\s*;/u.exec(text);
    if (importMatch?.[1]) {
      const specifier = importMatch[1];
      const record: ImportRecord = { specifier };
      const simple = specifier.split(".").pop();
      if (simple && /^[A-Z]/u.test(simple)) {
        const resolved =
          findSourceByBasename(root, `${simple}.java`) ??
          resolveSpecifier(root, rel, `./${simple}`);
        if (resolved) record.resolvedPath = resolved;
      }
      imports.push(record);
      return;
    }

    const typeMatch =
      /^(?:(?:public|protected|private|abstract|final|sealed|static|strictfp)\s+)*(class|interface|enum|record)\s+([A-Za-z_]\w*)/u.exec(
        text,
      );
    if (typeMatch?.[1] && typeMatch[2]) {
      const rawKind = typeMatch[1];
      const name = typeMatch[2];
      const kind: SymbolKind =
        rawKind === "interface"
          ? "interface"
          : rawKind === "enum" || rawKind === "record"
            ? "type"
            : "class";
      const exported = /\bpublic\b/u.test(text);
      const extendsMatch = /\bextends\s+([A-Za-z_][\w.]*)/u.exec(text);
      const implementsMatch = /\bimplements\s+([^{]+)/u.exec(text);
      const symbol: CodeSymbol = {
        kind,
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "java",
      };
      if (extendsMatch?.[1]) {
        symbol.extendsNames = [extendsMatch[1].split("<")[0]!.split(".").pop()!];
      }
      if (implementsMatch?.[1]) {
        symbol.implementsNames = implementsMatch[1]
          .split(",")
          .map((part) => part.trim().split("<")[0]!.split(".").pop()!)
          .filter(Boolean);
      }
      symbols.push(symbol);
      if (exported) exports.push(name);
      return;
    }

    const methodMatch =
      /^(?:(?:public|protected|private|static|final|synchronized|abstract|default|native)\s+)+(?:<[^>]+>\s+)?[\w.<>,\[\]?]+\s+([A-Za-z_]\w*)\s*\(/u.exec(
        text,
      );
    if (methodMatch?.[1] && methodMatch[1] !== text.split(/\s+/u)[0]) {
      const name = methodMatch[1];
      if (["if", "for", "while", "switch", "catch", "return", "new", "throw"].includes(name)) {
        return;
      }
      const exported = /\bpublic\b/u.test(text);
      symbols.push({
        kind: "method",
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, "").replace(/;\s*$/u, ""),
        path: rel,
        language: "java",
      });
      if (exported) exports.push(name);
    }
  });

  return {
    path: rel,
    language: "java",
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}

function extractCppLikeFile(
  root: string,
  rel: string,
  source: string,
  fingerprint: FileFingerprint,
  language: "c" | "cpp",
): FileSymbolRecord {
  const lines = source.split(/\r?\n/u);
  const symbols: CodeSymbol[] = [];
  const imports: ImportRecord[] = [];
  const exports: string[] = [];

  lines.forEach((raw, index) => {
    const line = index + 1;
    const text = raw.trim();
    if (!text || text.startsWith("//")) return;

    const includeMatch = /^#\s*include\s*([<"])([^>"]+)[>"]/u.exec(text);
    if (includeMatch?.[1] && includeMatch[2]) {
      const quoted = includeMatch[1] === '"';
      const specifier = includeMatch[2];
      const record: ImportRecord = {
        specifier: quoted ? `"${specifier}"` : `<${specifier}>`,
      };
      if (quoted) {
        const resolved =
          resolveSpecifier(root, rel, `./${specifier}`) ??
          findSourceByBasename(root, specifier.split("/").pop()!);
        if (resolved) record.resolvedPath = resolved;
      }
      imports.push(record);
      return;
    }

    if (language === "cpp") {
      const usingMatch = /^using\s+(?:namespace\s+)?([^;]+);/u.exec(text);
      if (usingMatch?.[1]) {
        imports.push({ specifier: usingMatch[1].trim() });
        return;
      }

      const classMatch =
        /^(?:template\s*<[^>]*>\s*)?(class|struct)\s+([A-Za-z_]\w*)/u.exec(text);
      if (classMatch?.[1] && classMatch[2]) {
        const name = classMatch[2];
        const kind: SymbolKind = classMatch[1] === "struct" ? "struct" : "class";
        const bases = /\s*:\s*([^{]+)/u.exec(text)?.[1];
        const symbol: CodeSymbol = {
          kind,
          name,
          exported: true,
          startLine: line,
          endLine: line,
          signature: text.replace(/\s*\{\s*$/u, ""),
          path: rel,
          language,
        };
        if (bases) {
          symbol.extendsNames = bases
            .split(",")
            .map((part) =>
              part
                .replace(/^\s*(?:public|protected|private|virtual)\s+/u, "")
                .trim()
                .split("<")[0]!
                .split("::")
                .pop()!,
            )
            .filter(Boolean);
        }
        symbols.push(symbol);
        exports.push(name);
        return;
      }
    }

    const enumMatch = /^(?:typedef\s+)?enum(?:\s+class)?\s+([A-Za-z_]\w*)/u.exec(text);
    if (enumMatch?.[1]) {
      symbols.push({
        kind: "type",
        name: enumMatch[1],
        exported: true,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language,
      });
      exports.push(enumMatch[1]);
      return;
    }

    const structMatch = /^(?:typedef\s+)?struct\s+([A-Za-z_]\w*)/u.exec(text);
    if (structMatch?.[1] && language === "c") {
      symbols.push({
        kind: "struct",
        name: structMatch[1],
        exported: true,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language,
      });
      exports.push(structMatch[1]);
      return;
    }

    // Top-level function: return-type name(
    if (/^(?:template\s*<[^>]*>\s*)?(?:[\w:<>*&]+(?:\s+|\s*[*&]\s*))+([A-Za-z_]\w*)\s*\(/u.test(text) &&
      !/^\s*(?:if|for|while|switch|return|else)\b/u.test(text) &&
      !text.includes("=")) {
      const fn =
        /^(?:template\s*<[^>]*>\s*)?(?:[\w:<>*&]+(?:\s+|\s*[*&]\s*))+([A-Za-z_]\w*)\s*\(/u.exec(
          text,
        );
      if (fn?.[1] && !["if", "for", "while", "switch", "return"].includes(fn[1])) {
        // Skip constructors named after known class patterns when indented.
        if (/^\s+/u.test(raw)) {
          symbols.push({
            kind: "method",
            name: fn[1],
            exported: false,
            startLine: line,
            endLine: line,
            signature: text.replace(/\s*\{\s*$/u, "").replace(/;\s*$/u, ""),
            path: rel,
            language,
          });
        } else {
          symbols.push({
            kind: "function",
            name: fn[1],
            exported: true,
            startLine: line,
            endLine: line,
            signature: text.replace(/\s*\{\s*$/u, "").replace(/;\s*$/u, ""),
            path: rel,
            language,
          });
          exports.push(fn[1]);
        }
      }
    }
  });

  return {
    path: rel,
    language,
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}

function extractCppFile(
  root: string,
  rel: string,
  source: string,
  fingerprint: FileFingerprint,
): FileSymbolRecord {
  return extractCppLikeFile(root, rel, source, fingerprint, "cpp");
}

function extractCFile(
  root: string,
  rel: string,
  source: string,
  fingerprint: FileFingerprint,
): FileSymbolRecord {
  return extractCppLikeFile(root, rel, source, fingerprint, "c");
}

function extractCSharpFile(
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

    const usingMatch = /^using\s+(?:static\s+)?([A-Za-z_][\w.]*)\s*;/u.exec(text);
    if (usingMatch?.[1]) {
      const specifier = usingMatch[1];
      const record: ImportRecord = { specifier };
      const simple = specifier.split(".").pop();
      if (simple && /^[A-Z]/u.test(simple)) {
        const resolved =
          findSourceByBasename(root, `${simple}.cs`) ??
          resolveSpecifier(root, rel, `./${simple}`);
        if (resolved) record.resolvedPath = resolved;
      }
      imports.push(record);
      return;
    }

    const typeMatch =
      /^(?:(?:public|internal|protected|private|abstract|sealed|static|partial|readonly)\s+)*(class|interface|struct|enum|record)\s+([A-Za-z_]\w*)/u.exec(
        text,
      );
    if (typeMatch?.[1] && typeMatch[2]) {
      const rawKind = typeMatch[1];
      const name = typeMatch[2];
      const kind: SymbolKind =
        rawKind === "interface"
          ? "interface"
          : rawKind === "struct"
            ? "struct"
            : rawKind === "enum" || rawKind === "record"
              ? "type"
              : "class";
      const exported = /\bpublic\b/u.test(text);
      const bases = /:\s*([^{]+)/u.exec(text)?.[1];
      const symbol: CodeSymbol = {
        kind,
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "csharp",
      };
      if (bases) {
        const names = bases
          .split(",")
          .map((part) => part.trim().split("<")[0]!.split(".").pop()!)
          .filter(Boolean);
        if (kind === "interface") symbol.extendsNames = names;
        else if (names.length > 0) {
          symbol.extendsNames = [names[0]!];
          if (names.length > 1) symbol.implementsNames = names.slice(1);
        }
      }
      symbols.push(symbol);
      if (exported) exports.push(name);
      return;
    }

    const methodMatch =
      /^(?:(?:public|private|protected|internal|static|virtual|override|async|sealed|extern)\s+)+[\w.<>,\[\]?]+\s+([A-Za-z_]\w*)\s*\(/u.exec(
        text,
      );
    if (methodMatch?.[1]) {
      const name = methodMatch[1];
      if (["if", "for", "while", "switch", "catch", "return", "using"].includes(name)) {
        return;
      }
      const exported = /\bpublic\b/u.test(text);
      symbols.push({
        kind: "method",
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, "").replace(/;\s*$/u, ""),
        path: rel,
        language: "csharp",
      });
      if (exported) exports.push(name);
    }
  });

  return {
    path: rel,
    language: "csharp",
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}

function extractPhpFile(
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
    if (!text || text.startsWith("//") || text.startsWith("#") || text.startsWith("*")) {
      return;
    }

    const useMatch = /^use\s+(function\s+|const\s+)?([^;]+);/u.exec(text);
    if (useMatch?.[2]) {
      const specifier = useMatch[2].trim().split(/\s+as\s+/iu)[0]!.trim();
      const record: ImportRecord = { specifier };
      const simple = specifier.split("\\").pop();
      if (simple && /^[A-Z]/u.test(simple)) {
        const resolved =
          findSourceByBasename(root, `${simple}.php`) ??
          resolveSpecifier(root, rel, `./${simple}`);
        if (resolved) record.resolvedPath = resolved;
      }
      imports.push(record);
      return;
    }

    const requireMatch =
      /^(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/u.exec(text);
    if (requireMatch?.[1]) {
      const specifier = requireMatch[1];
      const record: ImportRecord = { specifier };
      const resolved = resolveSpecifier(root, rel, specifier.startsWith(".") ? specifier : `./${specifier}`);
      if (resolved) record.resolvedPath = resolved;
      imports.push(record);
      return;
    }

    const typeMatch =
      /^(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+([A-Za-z_]\w*)/u.exec(
        text,
      );
    if (typeMatch?.[1] && typeMatch[2]) {
      const rawKind = typeMatch[1];
      const name = typeMatch[2];
      const kind: SymbolKind =
        rawKind === "interface" || rawKind === "trait"
          ? "interface"
          : rawKind === "enum"
            ? "type"
            : "class";
      const extendsMatch = /\bextends\s+([A-Za-z_\\]\w*)/u.exec(text);
      const implementsMatch = /\bimplements\s+([^{]+)/u.exec(text);
      const symbol: CodeSymbol = {
        kind,
        name,
        exported: true,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "php",
      };
      if (extendsMatch?.[1]) {
        symbol.extendsNames = [extendsMatch[1].split("\\").pop()!];
      }
      if (implementsMatch?.[1]) {
        symbol.implementsNames = implementsMatch[1]
          .split(",")
          .map((part) => part.trim().split("\\").pop()!)
          .filter(Boolean);
      }
      symbols.push(symbol);
      exports.push(name);
      return;
    }

    const fnMatch =
      /^(?:(?:public|protected|private|static|final|abstract)\s+)*function\s+&?([A-Za-z_]\w*)/u.exec(
        text,
      );
    if (fnMatch?.[1] && !fnMatch[1].startsWith("__")) {
      const name = fnMatch[1];
      const isMethod = /(?:public|protected|private|static)\s+/.test(text);
      const exported = !/\bprivate\b|\bprotected\b/u.test(text);
      symbols.push({
        kind: isMethod ? "method" : "function",
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, "").replace(/;\s*$/u, ""),
        path: rel,
        language: "php",
      });
      if (exported) exports.push(name);
    }
  });

  return {
    path: rel,
    language: "php",
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}

function extractSwiftFile(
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

    const importMatch = /^import\s+(?:(?:class|struct|enum|protocol|func|var)\s+)?([A-Za-z_][\w.]*)/u.exec(
      text,
    );
    if (importMatch?.[1]) {
      const specifier = importMatch[1];
      const record: ImportRecord = { specifier };
      const simple = specifier.split(".").pop();
      if (simple) {
        const resolved =
          findSourceByBasename(root, `${simple}.swift`) ??
          resolveSpecifier(root, rel, `./${simple}`);
        if (resolved) record.resolvedPath = resolved;
      }
      imports.push(record);
      return;
    }

    const typeMatch =
      /^(?:(?:public|open|internal|fileprivate|private|final)\s+)*(class|struct|enum|protocol|actor)\s+([A-Za-z_]\w*)/u.exec(
        text,
      );
    if (typeMatch?.[1] && typeMatch[2]) {
      const rawKind = typeMatch[1];
      const name = typeMatch[2];
      const kind: SymbolKind =
        rawKind === "protocol"
          ? "interface"
          : rawKind === "struct"
            ? "struct"
            : rawKind === "enum"
              ? "type"
              : "class";
      const exported = /^(?:public|open)\b/u.test(text) || !/^(?:private|fileprivate)\b/u.test(text);
      const bases = /:\s*([^{]+)/u.exec(text)?.[1];
      const symbol: CodeSymbol = {
        kind,
        name,
        exported,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "swift",
      };
      if (bases) {
        const names = bases
          .split(",")
          .map((part) => part.trim().split("<")[0]!.split(".").pop()!)
          .filter(Boolean);
        if (rawKind === "protocol") symbol.extendsNames = names;
        else if (names.length > 0) {
          symbol.extendsNames = [names[0]!];
          if (names.length > 1) symbol.implementsNames = names.slice(1);
        }
      }
      symbols.push(symbol);
      if (exported) exports.push(name);
      return;
    }

    const fnMatch =
      /^(?:(?:public|open|internal|fileprivate|private|static|class|mutating|override)\s+)*func\s+([A-Za-z_]\w*)/u.exec(
        text,
      );
    if (fnMatch?.[1]) {
      const name = fnMatch[1];
      const exported = /^(?:public|open)\b/u.test(text) || !/^(?:private|fileprivate)\b/u.test(text);
      const indented = /^\s+/u.test(raw);
      symbols.push({
        kind: indented ? "method" : "function",
        name,
        exported: exported && !indented,
        startLine: line,
        endLine: line,
        signature: text.replace(/\s*\{\s*$/u, ""),
        path: rel,
        language: "swift",
      });
      if (exported && !indented) exports.push(name);
    }
  });

  return {
    path: rel,
    language: "swift",
    fingerprint,
    symbols,
    imports,
    exports: [...new Set(exports)].sort(),
  };
}
