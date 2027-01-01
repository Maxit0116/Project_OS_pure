/**
 * Milestone X10-B #1 — Impact Cone Minimal Test Selector.
 *
 * Given changed file paths and a SymbolGraph (or reverse-import adjacency map),
 * walk reverse dependencies up to a configurable hop depth and return the
 * minimal set of impacted test files, ranked by distance + symbol overlap.
 */

import { basename, dirname, extname } from "node:path";

import { SymbolGraph, normalizeRel } from "./symbol-graph.js";

export interface ReverseAdjacencyMap {
  /** For each file, the set of files that import / reference it. */
  getImporters(path: string): readonly string[] | Iterable<string>;
  getFile?(path: string):
    | {
        symbols?: readonly { name: string; exported?: boolean }[];
        exports?: readonly string[];
      }
    | undefined;
  listFiles?(): readonly { path: string }[];
  findSymbolDefinitions?(name: string): readonly { path: string }[];
}

export interface ImpactConeOptions {
  /** Reverse-dependency hop budget (default 3). */
  maxDepth?: number;
  /** Hard cap on returned tests (default 32). */
  maxTests?: number;
  /**
   * Optional explicit reverse adjacency. When omitted, `graph.getImporters`
   * is used (SymbolGraph also contributes reexport / type edges).
   */
  reverseAdjacency?: ReverseAdjacencyMap;
  /** Include the changed files themselves when they are tests (default true). */
  includeChangedTests?: boolean;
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
}

const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_MAX_TESTS = 32;

/**
 * Heuristic: identify unit/integration test files across common languages.
 * Covers TS/JS `.test`/`.spec`, Python `test_*.py` / `*_test.py`, Go
 * `*_test.go`, Rust `tests/` + `*_test.rs`, Java `*Test.java`, etc.
 */
export function isTestFile(path: string): boolean {
  const rel = normalizeRel(path);
  const base = basename(rel);
  const ext = extname(base).toLowerCase();
  const nameNoExt = base.slice(0, base.length - ext.length);
  const lower = rel.toLowerCase();
  const parts = lower.split("/");

  if (parts.includes("__tests__") || parts.includes("__test__")) return true;
  if (parts.includes("tests") || parts.includes("test") || parts.includes("spec")) {
    // Directory named tests/test/spec — only count source-like leaves.
    if (
      [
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
      ].includes(ext)
    ) {
      // Avoid treating production `src/test/helpers.ts` style as definitive;
      // still accept when filename also looks like a test, or path is */tests/*.
      if (parts.includes("tests") || /\.(?:test|spec)\./iu.test(base)) return true;
      if (/^test_/iu.test(base) || /_test$/iu.test(nameNoExt)) return true;
      if (/Test$/u.test(nameNoExt) || /Tests$/u.test(nameNoExt)) return true;
      if (parts[parts.length - 2] === "tests") return true;
    }
  }

  if (/\.(?:test|spec)\.(?:[cm]?[jt]sx?|mjs|cjs)$/iu.test(base)) return true;
  if (ext === ".py" && (/^test_/iu.test(base) || /_test\.py$/iu.test(base))) {
    return true;
  }
  if (ext === ".go" && /_test\.go$/iu.test(base)) return true;
  if (ext === ".rs" && (/_test\.rs$/iu.test(base) || parts.includes("tests"))) {
    return true;
  }
  if (ext === ".java" && /(?:Test|Tests|IT|Spec)$/u.test(nameNoExt)) return true;
  if (ext === ".cs" && /(?:Test|Tests|Spec)$/u.test(nameNoExt)) return true;
  if (ext === ".php" && /(?:Test|Spec)$/u.test(nameNoExt)) return true;
  if (ext === ".swift" && /(?:Test|Tests|Spec)$/u.test(nameNoExt)) return true;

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
    };
  }

  const changedExports = collectExportNames(seeds, graph);
  const distance = new Map<string, number>();
  const reasons = new Map<string, string[]>();
  const queue: string[] = [];

  for (const seed of seeds) {
    distance.set(seed, 0);
    reasons.set(seed, ["changed"]);
    queue.push(seed);
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const depth = distance.get(current) ?? 0;
    if (depth >= maxDepth) continue;

    for (const importer of listImporters(adjacency, graph, current)) {
      const next = normalizeRel(importer);
      if (!next || next === current) continue;
      const nextDepth = depth + 1;
      const existing = distance.get(next);
      if (existing !== undefined && existing <= nextDepth) {
        const list = reasons.get(next) ?? [];
        const reason = `imports:${current}`;
        if (!list.includes(reason)) {
          list.push(reason);
          reasons.set(next, list);
        }
        continue;
      }
      distance.set(next, nextDepth);
      reasons.set(next, [`imports:${current}`]);
      queue.push(next);
    }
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
  };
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
