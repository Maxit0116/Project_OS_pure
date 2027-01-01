/**
 * Milestone X10-B #7 — Git `diff-tree` Persistent Incremental Symbol Index.
 *
 * Persists SymbolGraph snapshots under `.projectos/cache/symbol-graph.v1.json`
 * keyed by `headSha` + per-file mtime/size fingerprints. On reload, computes
 * dirty files via `git diff-tree` (mtime fallback) and updates only those paths.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  SymbolGraph,
  fingerprintFile,
  normalizeRel,
  type SymbolGraphSnapshot,
} from "./symbol-graph.js";
import type { FileFingerprint, FileSymbolRecord, SymbolGraphIndexStats } from "./types.js";

const DEFAULT_CACHE_REL = join(".projectos", "cache", "symbol-graph.v1.json");

export interface FileStatFingerprint {
  mtimeMs: number;
  size: number;
}

export interface PersistedSymbolGraphCache {
  version: 1;
  headSha: string | null;
  updatedAt: string;
  /** Lightweight mtime/size map used for invalidation without hashing. */
  fingerprints: Record<string, FileStatFingerprint>;
  snapshot: SymbolGraphSnapshot;
}

export interface IncrementalSymbolCacheOptions {
  root: string;
  /** Absolute or repo-relative cache path. */
  cachePath?: string;
  symbolGraph?: SymbolGraph;
  /** Persist inlined sources (larger cache; default false — reload from disk). */
  includeSources?: boolean;
  /** Injected git runner for tests. */
  runGit?: (
    args: string[],
    cwd: string,
  ) => { ok: boolean; stdout: string; stderr: string };
}

export interface IncrementalSyncStats {
  cacheHit: boolean;
  headSha: string | null;
  previousHeadSha: string | null;
  changedFiles: string[];
  addedFiles: string[];
  deletedFiles: string[];
  dirtyFiles: string[];
  indexStats: SymbolGraphIndexStats;
  usedGitDiffTree: boolean;
  usedMtimeFallback: boolean;
  persistedPath: string;
}

export class IncrementalSymbolCache {
  readonly root: string;
  readonly cachePath: string;
  private readonly graph: SymbolGraph;
  private readonly includeSources: boolean;
  private readonly runGit: NonNullable<IncrementalSymbolCacheOptions["runGit"]>;
  private lastHeadSha: string | null = null;

  constructor(options: IncrementalSymbolCacheOptions) {
    this.root = options.root;
    this.graph = options.symbolGraph ?? new SymbolGraph({ root: options.root });
    this.cachePath = resolveCachePath(options.root, options.cachePath);
    this.includeSources = options.includeSources ?? false;
    this.runGit =
      options.runGit ??
      ((args, cwd) => {
        try {
          const result = spawnSync("git", args, {
            cwd,
            encoding: "utf8",
            env: process.env,
          });
          return {
            ok: (result.status ?? 1) === 0,
            stdout: result.stdout?.toString?.() ?? String(result.stdout ?? ""),
            stderr: result.stderr?.toString?.() ?? String(result.stderr ?? ""),
          };
        } catch {
          return { ok: false, stdout: "", stderr: "git-error" };
        }
      });
  }

  getSymbolGraph(): SymbolGraph {
    return this.graph;
  }

  getCachePath(): string {
    return this.cachePath;
  }

  getLastHeadSha(): string | null {
    return this.lastHeadSha;
  }

  /**
   * Load cache (if valid) then incrementally sync dirty files against HEAD.
   * Full `index()` runs only when no usable cache exists.
   */
  sync(): IncrementalSyncStats {
    const headSha = this.readHeadSha();
    const previous = this.readCacheFile();
    const previousHeadSha = previous?.headSha ?? null;
    this.lastHeadSha = previousHeadSha;

    let cacheHit = false;
    let usedGitDiffTree = false;
    let usedMtimeFallback = false;
    let changedFiles: string[] = [];
    let addedFiles: string[] = [];
    let deletedFiles: string[] = [];

    if (previous && previous.version === 1 && previous.snapshot?.files) {
      this.graph.hydrateSnapshot(previous.snapshot);
      cacheHit = true;
      this.lastHeadSha = previousHeadSha;

      if (headSha && previousHeadSha && headSha !== previousHeadSha) {
        const diff = this.diffTree(previousHeadSha, headSha);
        if (diff) {
          usedGitDiffTree = true;
          changedFiles = diff.changed;
          addedFiles = diff.added;
          deletedFiles = diff.deleted;
        } else {
          usedMtimeFallback = true;
          const dirty = this.diffByMtime(previous.fingerprints);
          changedFiles = dirty.changed;
          addedFiles = dirty.added;
          deletedFiles = dirty.deleted;
        }
      } else {
        // Same HEAD (or no git) — still catch uncommitted dirty files.
        usedMtimeFallback = true;
        const dirty = this.diffByMtime(previous.fingerprints);
        changedFiles = dirty.changed;
        addedFiles = dirty.added;
        deletedFiles = dirty.deleted;
      }
    }

    const dirtyFiles = unique([
      ...changedFiles,
      ...addedFiles,
      ...deletedFiles,
    ]);

    let indexStats: SymbolGraphIndexStats;
    if (!cacheHit) {
      indexStats = this.graph.index();
    } else {
      // Always probe for brand-new sources missing from the prior fingerprint map.
      const discovered = this.discoverUntrackedSources(previous?.fingerprints ?? {});
      if (discovered.length > 0) {
        addedFiles = unique([...addedFiles, ...discovered]);
        dirtyFiles.push(...discovered);
      }

      if (dirtyFiles.length > 0) {
        indexStats = this.graph.updateFiles(unique(dirtyFiles));
      } else {
        indexStats = {
          scanned: 0,
          indexed: 0,
          skippedUnchanged: this.graph.listFiles().length,
          pruned: 0,
          errors: 0,
        };
      }
    }

    this.lastHeadSha = headSha;
    this.persist();

    return {
      cacheHit,
      headSha,
      previousHeadSha,
      changedFiles: unique(changedFiles).sort(),
      addedFiles: unique(addedFiles).sort(),
      deletedFiles: unique(deletedFiles).sort(),
      dirtyFiles: unique(dirtyFiles).sort(),
      indexStats,
      usedGitDiffTree,
      usedMtimeFallback,
      persistedPath: this.cachePath,
    };
  }

  /** Write the current graph snapshot + fingerprints to disk. */
  persist(): PersistedSymbolGraphCache {
    const headSha = this.readHeadSha();
    const files = this.graph.listFiles();
    const fingerprints: Record<string, FileStatFingerprint> = {};
    for (const record of files) {
      const abs = join(this.root, record.path);
      fingerprints[record.path] = fileStatFingerprint(abs, record.fingerprint);
    }
    const payload: PersistedSymbolGraphCache = {
      version: 1,
      headSha,
      updatedAt: new Date().toISOString(),
      fingerprints,
      snapshot: this.graph.exportSnapshot({
        includeSources: this.includeSources,
      }),
    };
    mkdirSync(dirname(this.cachePath), { recursive: true });
    writeFileSync(this.cachePath, JSON.stringify(payload), "utf8");
    this.lastHeadSha = headSha;
    return payload;
  }

  /** Load cache payload without mutating the graph. */
  readCacheFile(): PersistedSymbolGraphCache | null {
    if (!existsSync(this.cachePath)) return null;
    try {
      const raw = JSON.parse(
        readFileSync(this.cachePath, "utf8"),
      ) as PersistedSymbolGraphCache;
      if (raw.version !== 1 || !raw.snapshot || !Array.isArray(raw.snapshot.files)) {
        return null;
      }
      return raw;
    } catch {
      return null;
    }
  }

  private readHeadSha(): string | null {
    const result = this.runGit(["rev-parse", "HEAD"], this.root);
    if (!result.ok) return null;
    const sha = result.stdout.trim();
    return /^[0-9a-f]{7,40}$/iu.test(sha) ? sha : null;
  }

  private diffTree(
    fromSha: string,
    toSha: string,
  ): { changed: string[]; added: string[]; deleted: string[] } | null {
    const result = this.runGit(
      ["diff-tree", "-r", "--name-status", "--no-commit-id", fromSha, toSha],
      this.root,
    );
    if (!result.ok) return null;
    const changed: string[] = [];
    const added: string[] = [];
    const deleted: string[] = [];
    for (const line of result.stdout.split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const tab = trimmed.indexOf("\t");
      if (tab < 0) continue;
      const status = trimmed.slice(0, tab).trim();
      const pathPart = trimmed.slice(tab + 1);
      // Renames: status R### \t old \t new
      const paths = pathPart.split("\t").map((p) => normalizeRel(p));
      const code = status[0]?.toUpperCase();
      if (code === "A") {
        added.push(paths[0]!);
      } else if (code === "D") {
        deleted.push(paths[0]!);
      } else if (code === "R" || code === "C") {
        if (paths[0]) deleted.push(paths[0]);
        if (paths[1]) added.push(paths[1]);
        if (paths[1]) changed.push(paths[1]);
      } else if (code === "M" || code === "T") {
        changed.push(paths[0]!);
      } else if (paths[0]) {
        changed.push(paths[0]);
      }
    }
    return {
      changed: unique(changed.filter(isLikelySourcePath)),
      added: unique(added.filter(isLikelySourcePath)),
      deleted: unique(deleted.filter(isLikelySourcePath)),
    };
  }

  private diffByMtime(previous: Record<string, FileStatFingerprint>): {
    changed: string[];
    added: string[];
    deleted: string[];
  } {
    const changed: string[] = [];
    const deleted: string[] = [];
    const known = new Set<string>();

    for (const [rel, prev] of Object.entries(previous)) {
      known.add(rel);
      const abs = join(this.root, rel);
      if (!existsSync(abs)) {
        deleted.push(rel);
        continue;
      }
      try {
        const st = statSync(abs);
        if (!st.isFile()) {
          deleted.push(rel);
          continue;
        }
        const current = {
          mtimeMs: Math.trunc(st.mtimeMs),
          size: st.size,
        };
        if (current.mtimeMs !== prev.mtimeMs || current.size !== prev.size) {
          changed.push(rel);
        }
      } catch {
        deleted.push(rel);
      }
    }

    // Uncommitted new files: walk via graph index targets by probing previous keys' dirs is hard;
    // discoverUntrackedSources handles post-pass. Also check git status porcelain.
    const added: string[] = [];
    const status = this.runGit(
      ["status", "--porcelain", "-u", "--", "*.ts", "*.tsx", "*.js", "*.jsx", "*.py", "*.go", "*.rs", "*.java"],
      this.root,
    );
    if (status.ok) {
      for (const line of status.stdout.split(/\r?\n/u)) {
        if (!line.trim()) continue;
        const path = normalizeRel(line.slice(3).trim().split(" -> ").pop()!);
        if (!path || known.has(path)) continue;
        if (!isLikelySourcePath(path)) continue;
        if (existsSync(join(this.root, path))) added.push(path);
      }
    }

    return {
      changed: unique(changed),
      added: unique(added),
      deleted: unique(deleted),
    };
  }

  private discoverUntrackedSources(
    previous: Record<string, FileStatFingerprint>,
  ): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const consider = (relRaw: string): void => {
      const rel = normalizeRel(relRaw);
      if (!rel || seen.has(rel) || previous[rel]) return;
      if (!isLikelySourcePath(rel)) return;
      if (this.graph.getFile(rel)) return;
      if (!existsSync(join(this.root, rel))) return;
      seen.add(rel);
      out.push(rel);
    };

    // Tracked files present on HEAD but missing from the prior fingerprint map.
    const listed = this.runGit(["ls-files"], this.root);
    if (listed.ok) {
      for (const line of listed.stdout.split(/\r?\n/u)) {
        consider(line.trim());
      }
    }

    // Uncommitted / untracked sources (mtime fallback companion).
    const status = this.runGit(["status", "--porcelain", "-u"], this.root);
    if (status.ok) {
      for (const line of status.stdout.split(/\r?\n/u)) {
        if (!line.trim()) continue;
        const path = line.slice(3).trim().split(" -> ").pop() ?? "";
        consider(path);
      }
    }

    return out;
  }
}

function resolveCachePath(root: string, cachePath?: string): string {
  if (!cachePath) return join(root, DEFAULT_CACHE_REL);
  if (cachePath.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(cachePath)) {
    return cachePath;
  }
  return join(root, cachePath);
}

function fileStatFingerprint(
  abs: string,
  recordFp?: FileFingerprint,
): FileStatFingerprint {
  try {
    const st = statSync(abs);
    return { mtimeMs: Math.trunc(st.mtimeMs), size: st.size };
  } catch {
    return { mtimeMs: recordFp?.mtimeMs ?? 0, size: 0 };
  }
}

function isLikelySourcePath(path: string): boolean {
  const rel = normalizeRel(path).toLowerCase();
  if (!rel || rel.startsWith(".projectos/")) return false;
  return /\.(?:[cm]?[jt]sx?|mjs|cjs|py|go|rs|java|cs|cpp|cc|cxx|c|h|hpp|php|swift)$/u.test(
    rel,
  );
}

function unique(values: string[]): string[] {
  return [...new Set(values.map(normalizeRel).filter(Boolean))];
}

function mergeStats(
  a: SymbolGraphIndexStats,
  b: SymbolGraphIndexStats,
): SymbolGraphIndexStats {
  return {
    scanned: a.scanned + b.scanned,
    indexed: a.indexed + b.indexed,
    skippedUnchanged: a.skippedUnchanged + b.skippedUnchanged,
    pruned: a.pruned + b.pruned,
    errors: a.errors + b.errors,
  };
}

/** Test helper: build a fingerprint map from records currently on disk. */
export function buildStatFingerprints(
  root: string,
  files: readonly FileSymbolRecord[],
): Record<string, FileStatFingerprint> {
  const out: Record<string, FileStatFingerprint> = {};
  for (const file of files) {
    out[file.path] = fileStatFingerprint(join(root, file.path), file.fingerprint);
  }
  return out;
}

export { fingerprintFile };
