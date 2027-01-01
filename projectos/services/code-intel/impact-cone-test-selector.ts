/**
 * Milestone X10-B / X11-C — Impact Cone Minimal Test Selector.
 *
 * Given changed file paths and a SymbolGraph (or reverse-import adjacency map),
 * walk reverse dependencies up to a configurable hop depth and return the
 * minimal set of impacted test files, ranked by distance + symbol overlap.
 *
 * X11-C adds first-class 10-language test discovery, cycle-safe BFS with a
 * hard max-node guard, and monorepo alias–aware reverse edge enrichment.
 */

import { basename, dirname, extname } from "node:path";

import {
  loadMonorepoAliasIndex,
  resolveMonorepoAlias,
  type MonorepoAliasIndex,
} from "./monorepo-path-aliases.js";
import { SymbolGraph, normalizeRel } from "./symbol-graph.js";

export interface ReverseAdjacencyMap {
  /** For each file, the set of files that import / reference it. */
  getImporters(path: string): readonly string[] | Iterable<string>;
  getFile?(path: string):
    | {
        symbols?: readonly { name: string; exported?: boolean }[];
        exports?: readonly string[];
        imports?: readonly {
          specifier: string;
          resolvedPath?: string;
        }[];
      }
    | undefined;
  listFiles?(): readonly {
    path: string;
    imports?: readonly { specifier: string; resolvedPath?: string }[];
  }[];
  findSymbolDefinitions?(name: string): readonly { path: string }[];
}

export interface ImpactConeOptions {
  /** Reverse-dependency hop budget (default 3). */
  maxDepth?: number;
  /** Hard cap on returned tests (default 32). */
  maxTests?: number;
  /**
   * Hard cap on unique nodes visited during reverse BFS (default 10_000).
   * Prevents cyclic / pathological graphs from stalling or blowing memory.
   */
  maxNodes?: number;
  /**
   * Optional explicit reverse adjacency. When omitted, `graph.getImporters`
   * is used (SymbolGraph also contributes reexport / type edges).
   */
  reverseAdjacency?: ReverseAdjacencyMap;
  /** Include the changed files themselves when they are tests (default true). */
  includeChangedTests?: boolean;
  /**
   * Workspace root used to load tsconfig / go.mod / Cargo.toml aliases when
   * enriching unresolved import edges. Defaults to SymbolGraph.root.
   */
  workspaceRoot?: string;
  /** Precomputed monorepo alias index (tests / callers may inject). */
  aliasIndex?: MonorepoAliasIndex;
  /** Disable alias enrichment (default false = enabled when a root is known). */
  resolveAliases?: boolean;
}

export interface ImpactedTestFile {
  path: string;
  /** Hop distance from nearest changed file (0 = changed test itself). */
  distance: number;
  /** Count of exported symbols from the impact cone referenced by this test. */
  symbolOverlap: number;
  reasons: string[];
}

export interface ImpactConeResult {
  tests: ImpactedTestFile[];
  /** True when no dependency-reachable tests were found and a fallback ran. */
  fallback: boolean;
  fallbackReason?: string;
  /** Unique files visited during reverse BFS (including seeds). */
  scannedFiles: string[];
  maxDepth: number;
  /** True when BFS stopped early due to the maxNodes guard. */
  truncated?: boolean;
  /** Nodes visited before truncation / completion. */
  visitedCount?: number;
}

const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_MAX_TESTS = 32;
const DEFAULT_MAX_NODES = 10_000;

/** Source extensions treated as first-class across the X8-D language set. */
const SOURCE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".cs",
  ".cpp",
  ".cc",
  ".cxx",
  ".c",
  ".php",
  ".swift",
]);

/**
 * Heuristic: identify unit/integration test files across all 10 X8-D languages.
 *
 * Examples covered:
 * - TypeScript/JS: `*.test.ts`, `*.spec.tsx`
 * - Python: `test_*.py`, `*_test.py`
 * - Go: `*_test.go`
 * - Rust: `*_test.rs`, `tests/*.rs`
 * - Java: `*Test.java`, `*Tests.java`, `*IT.java`
 * - C++: `*_test.cpp`, `*_test.cc`
 * - C: `test_*.c`, `*_test.c`
 * - C#: `*Tests.cs`, `*Test.cs`
 * - PHP: `*Test.php`
 * - Swift: `*Tests.swift`, `*Test.swift`
 */
export function isTestFile(path: string): boolean {
  const rel = normalizeRel(path);
  const base = basename(rel);
  const ext = extname(base).toLowerCase();
  const nameNoExt = base.slice(0, base.length - ext.length);
  const lower = rel.toLowerCase();
  const parts = lower.split("/");

  if (parts.includes("__tests__") || parts.includes("__test__")) {
    return SOURCE_EXTS.has(ext);
  }

  if (parts.includes("tests") || parts.includes("test") || parts.includes("spec")) {
    if (SOURCE_EXTS.has(ext)) {
      // Avoid treating production `src/test/helpers.ts` style as definitive;
      // still accept when filename also looks like a test, or path is */tests/*.
      if (parts.includes("tests") || /\.(?:test|spec)\./iu.test(base)) return true;
      if (/^test_/iu.test(base) || /_test$/iu.test(nameNoExt)) return true;
      if (/Test$/u.test(nameNoExt) || /Tests$/u.test(nameNoExt)) return true;
      if (/IT$/u.test(nameNoExt) || /Spec$/u.test(nameNoExt)) return true;
      if (parts[parts.length - 2] === "tests") return true;
    }
  }

  // TypeScript / JavaScript
  if (/\.(?:test|spec)\.(?:[cm]?[jt]sx?|mjs|cjs)$/iu.test(base)) return true;

  // Python
  if (ext === ".py" && (/^test_/iu.test(base) || /_test\.py$/iu.test(base))) {
    return true;
  }

  // Go
  if (ext === ".go" && /_test\.go$/iu.test(base)) return true;

  // Rust
  if (ext === ".rs" && (/_test\.rs$/iu.test(base) || parts.includes("tests"))) {
    return true;
  }

  // Java
  if (ext === ".java" && /(?:Test|Tests|IT|Spec)$/u.test(nameNoExt)) return true;

  // C#
  if (ext === ".cs" && /(?:Test|Tests|Spec)$/u.test(nameNoExt)) return true;

  // PHP
  if (ext === ".php" && /(?:Test|Tests|Spec)$/u.test(nameNoExt)) return true;

  // Swift
  if (ext === ".swift" && /(?:Test|Tests|Spec)$/u.test(nameNoExt)) return true;

  // C++ — `*_test.cpp` / `*_test.cc` / `*_test.cxx`
  if (
    [".cpp", ".cc", ".cxx"].includes(ext) &&
    (/_test$/iu.test(nameNoExt) || /^test_/iu.test(base))
  ) {
    return true;
  }

  // C — `test_*.c` / `*_test.c`
  if (ext === ".c" && (/^test_/iu.test(base) || /_test$/iu.test(nameNoExt))) {
    return true;
  }

  return false;
}

/**
 * Select the minimal impacted test set for a change set.
 */
export function selectImpactedTests(
  changedFiles: readonly string[],
  graph: SymbolGraph | ReverseAdjacencyMap,
  options: ImpactConeOptions = {},
): ImpactConeResult {
  const maxDepth = Math.max(0, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const maxTests = Math.max(1, options.maxTests ?? DEFAULT_MAX_TESTS);
  const maxNodes = Math.max(1, options.maxNodes ?? DEFAULT_MAX_NODES);
  const includeChangedTests = options.includeChangedTests !== false;
  const adjacency = options.reverseAdjacency ?? graph;

  const seeds = uniqueNormalized(changedFiles);
  if (seeds.length === 0) {
    return {
      tests: [],
      fallback: true,
      fallbackReason: "no-changed-files",
      scannedFiles: [],
      maxDepth,
      truncated: false,
      visitedCount: 0,
    };
  }

  const aliasIndex = resolveAliasIndex(graph, options);
  const aliasImporters = buildAliasReverseEdges(graph, aliasIndex);

  const changedExports = collectExportNames(seeds, graph);
  /** Visited-set + shortest distance; also drives cycle safety. */
  const distance = new Map<string, number>();
  const reasons = new Map<string, string[]>();
  const queue: string[] = [];
  let truncated = false;

  for (const seed of seeds) {
    distance.set(seed, 0);
    reasons.set(seed, ["changed"]);
    queue.push(seed);
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const depth = distance.get(current) ?? 0;
    if (depth >= maxDepth) continue;

    const importers = [
      ...listImporters(adjacency, graph, current),
      ...(aliasImporters.get(current) ?? []),
    ];

    for (const importer of importers) {
      const next = normalizeRel(importer);
      if (!next || next === current) continue;
      const nextDepth = depth + 1;
      const existing = distance.get(next);

      if (existing !== undefined) {
        // Already visited — cycle-safe: never re-enqueue. Still record reason.
        if (existing <= nextDepth) {
          const list = reasons.get(next) ?? [];
          const reason = `imports:${current}`;
          if (!list.includes(reason)) {
            list.push(reason);
            reasons.set(next, list);
          }
        }
        continue;
      }

      if (distance.size >= maxNodes) {
        truncated = true;
        break;
      }

      distance.set(next, nextDepth);
      reasons.set(next, [`imports:${current}`]);
      queue.push(next);
    }

    if (truncated) break;
  }

  const scannedFiles = [...distance.keys()].sort();
  const impacted: ImpactedTestFile[] = [];

  for (const [path, dist] of distance) {
    if (!isTestFile(path)) continue;
    if (dist === 0 && !includeChangedTests) continue;
    const overlap = scoreSymbolOverlap(path, changedExports, graph);
    impacted.push({
      path,
      distance: dist,
      symbolOverlap: overlap,
      reasons: [...(reasons.get(path) ?? [])].sort(),
    });
  }

  impacted.sort(compareImpacted);

  if (impacted.length > 0) {
    return {
      tests: impacted.slice(0, maxTests),
      fallback: false,
      scannedFiles,
      maxDepth,
      truncated,
      visitedCount: distance.size,
    };
  }

  // Fallback: nearest test files by shared directory / basename proximity.
  const fallbackTests = collectFallbackTests(seeds, graph, maxTests);
  return {
    tests: fallbackTests,
    fallback: true,
    fallbackReason:
      fallbackTests.length > 0
        ? "no-dependency-reachable-tests"
        : "no-tests-found",
    scannedFiles,
    maxDepth,
    truncated,
    visitedCount: distance.size,
  };
}

function resolveAliasIndex(
  graph: SymbolGraph | ReverseAdjacencyMap,
  options: ImpactConeOptions,
): MonorepoAliasIndex | null {
  if (options.resolveAliases === false) return null;
  if (options.aliasIndex) return options.aliasIndex;
  const root =
    options.workspaceRoot ??
    (graph instanceof SymbolGraph ? graph.root : undefined);
  if (!root) return null;
  try {
    return graph instanceof SymbolGraph
      ? graph.getAliasIndex()
      : loadMonorepoAliasIndex(root);
  } catch {
    return null;
  }
}

/**
 * Enrich reverse adjacency for files whose imports still carry unresolved
 * monorepo alias specifiers (e.g. hydrated snapshots taken before alias fix).
 */
function buildAliasReverseEdges(
  graph: SymbolGraph | ReverseAdjacencyMap,
  aliasIndex: MonorepoAliasIndex | null,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!aliasIndex) return out;

  const files =
    graph instanceof SymbolGraph
      ? graph.listFiles()
      : (graph.listFiles?.() ?? []);

  for (const file of files) {
    const imports =
      "imports" in file && Array.isArray(file.imports)
        ? file.imports
        : graph instanceof SymbolGraph
          ? (graph.getFile(file.path)?.imports ?? [])
          : (graph.getFile?.(file.path)?.imports ?? []);

    for (const edge of imports) {
      if (edge.resolvedPath) continue;
      const resolved = resolveMonorepoAlias(
        aliasIndex,
        edge.specifier,
        file.path,
      );
      if (!resolved) continue;
      const list = out.get(resolved) ?? [];
      if (!list.includes(file.path)) list.push(file.path);
      out.set(resolved, list);
    }
  }
  return out;
}

function compareImpacted(a: ImpactedTestFile, b: ImpactedTestFile): number {
  if (a.distance !== b.distance) return a.distance - b.distance;
  if (a.symbolOverlap !== b.symbolOverlap) return b.symbolOverlap - a.symbolOverlap;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

function uniqueNormalized(paths: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    const rel = normalizeRel(path);
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    out.push(rel);
  }
  return out;
}

function listImporters(
  adjacency: ReverseAdjacencyMap,
  graph: SymbolGraph | ReverseAdjacencyMap,
  path: string,
): string[] {
  const out = new Set<string>();
  for (const importer of adjacency.getImporters(path) ?? []) {
    out.add(normalizeRel(importer));
  }
  // SymbolGraph also exposes re-export barrels + type edges as reverse deps.
  if (graph instanceof SymbolGraph) {
    for (const barrel of graph.getReexportedBy(path)) out.add(barrel);
    for (const edge of graph.getRelationEdges(path)) {
      if (edge.toPath === path) out.add(edge.fromPath);
    }
  }
  return [...out];
}

function collectExportNames(
  seeds: readonly string[],
  graph: SymbolGraph | ReverseAdjacencyMap,
): Set<string> {
  const names = new Set<string>();
  for (const seed of seeds) {
    const record =
      graph instanceof SymbolGraph
        ? graph.getFile(seed)
        : graph.getFile?.(seed);
    if (!record) continue;
    for (const name of record.exports ?? []) names.add(name);
    for (const symbol of record.symbols ?? []) {
      if (symbol.exported !== false) names.add(symbol.name);
    }
  }
  return names;
}

function scoreSymbolOverlap(
  testPath: string,
  changedExports: Set<string>,
  graph: SymbolGraph | ReverseAdjacencyMap,
): number {
  if (changedExports.size === 0) return 0;
  let score = 0;
  if (graph instanceof SymbolGraph) {
    for (const name of changedExports) {
      const refs = graph.findSymbolReferences(name);
      if (refs.some((ref) => ref.path === testPath && !ref.isDefinition)) {
        score += 1;
      }
    }
    return score;
  }
  // Best-effort for plain adjacency maps: prefer shared basename tokens.
  const testBase = basename(testPath).toLowerCase();
  for (const name of changedExports) {
    if (testBase.includes(name.toLowerCase())) score += 1;
  }
  return score;
}

function collectFallbackTests(
  seeds: readonly string[],
  graph: SymbolGraph | ReverseAdjacencyMap,
  maxTests: number,
): ImpactedTestFile[] {
  const candidates: { path: string; score: number }[] = [];
  const knownPaths: string[] = [];
  if (graph instanceof SymbolGraph) {
    for (const file of graph.listFiles()) knownPaths.push(file.path);
  } else if (graph.listFiles) {
    for (const file of graph.listFiles()) knownPaths.push(file.path);
  }

  for (const path of knownPaths) {
    if (!isTestFile(path)) continue;
    let best = Number.POSITIVE_INFINITY;
    for (const seed of seeds) {
      best = Math.min(best, pathProximityScore(seed, path));
    }
    candidates.push({ path, score: best });
  }

  candidates.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });

  return candidates.slice(0, maxTests).map((item) => ({
    path: item.path,
    distance: Math.max(1, Math.min(99, item.score)),
    symbolOverlap: 0,
    reasons: ["fallback:path-proximity"],
  }));
}

/** Lower is closer — shared directory depth preferred. */
function pathProximityScore(from: string, to: string): number {
  const a = normalizeRel(from).split("/");
  const b = normalizeRel(to).split("/");
  let shared = 0;
  while (
    shared < a.length - 1 &&
    shared < b.length - 1 &&
    a[shared] === b[shared]
  ) {
    shared += 1;
  }
  const dirDistance = a.length - 1 - shared + (b.length - 1 - shared);
  const sameDir = dirname(from) === dirname(to) ? 0 : 2;
  return dirDistance + sameDir;
}
