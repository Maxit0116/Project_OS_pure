/**
 * Local zero-external-dep incremental hybrid global RAG index.
 *
 * Persists to `.projectos/code-intel-index.json` by default. When Node's
 * built-in `node:sqlite` is available, an optional SQLite sidecar can be used;
 * JSON remains the always-on fallback so CI never needs extra native deps.
 */

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): {
    all: (...params: unknown[]) => Array<Record<string, unknown>>;
    run: (...params: unknown[]) => void;
  };
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (path: string) => SqliteDatabase;
}

import { SymbolGraph, normalizeRel } from "./symbol-graph.js";
import type {
  ErrorSnapshotInput,
  HybridRagIndexStats,
  RagChunk,
  RagHit,
  RagQueryOptions,
  RagSourceKind,
  SupportedLanguage,
} from "./types.js";

const DEFAULT_INDEX_REL = join(".projectos", "code-intel-index.json");
const DOC_FILE_RE = /^(readme.*|agents\.md|claude\.md)$/iu;

export interface HybridRagIndexOptions {
  root: string;
  symbolGraph?: SymbolGraph;
  /** Override persist path (absolute or repo-relative). */
  indexPath?: string;
  /** Prefer node:sqlite when available (still writes JSON fallback). */
  preferSqlite?: boolean;
  gitLogLimit?: number;
}

interface PersistedIndex {
  version: 1;
  updatedAt: string;
  chunks: RagChunk[];
}

export class HybridRagIndex {
  readonly root: string;
  readonly indexPath: string;
  private readonly graph: SymbolGraph;
  private readonly gitLogLimit: number;
  private readonly preferSqlite: boolean;
  private chunks = new Map<string, RagChunk>();
  private sqliteAvailable: boolean | null = null;

  constructor(options: HybridRagIndexOptions) {
    this.root = options.root;
    this.graph = options.symbolGraph ?? new SymbolGraph({ root: options.root });
    this.indexPath = options.indexPath
      ? options.indexPath.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(options.indexPath)
        ? options.indexPath
        : join(options.root, options.indexPath)
      : join(options.root, DEFAULT_INDEX_REL);
    this.gitLogLimit = options.gitLogLimit ?? 50;
    this.preferSqlite = options.preferSqlite ?? false;
    this.load();
  }

  getSymbolGraph(): SymbolGraph {
    return this.graph;
  }

  listChunks(): RagChunk[] {
    return [...this.chunks.values()].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
  }

  recordErrorSnapshot(input: ErrorSnapshotInput): RagChunk {
    const id =
      input.id ??
      `error:${createHash("sha256").update(`${input.title}\n${input.text}`).digest("hex").slice(0, 16)}`;
    const chunk: RagChunk = {
      id,
      sourceKind: "error_snapshot",
      path: input.path ?? "errors/snapshot",
      title: input.title,
      text: input.text,
      tokenCount: estimateTokens(input.text),
      mtimeMs: Date.now(),
    };
    if (input.metadata) chunk.metadata = input.metadata;
    this.chunks.set(chunk.id, chunk);
    this.persist();
    return chunk;
  }

  /**
   * Rebuild incremental corpus from symbols, git history, repo docs, and
   * retained error snapshots.
   */
  index(): HybridRagIndexStats {
    this.graph.index();
    const retainedErrors = [...this.chunks.values()].filter(
      (chunk) => chunk.sourceKind === "error_snapshot",
    );
    this.chunks.clear();

    for (const file of this.graph.listFiles()) {
      for (const symbol of file.symbols) {
        const body = [
          symbol.signature,
          symbol.docComment ?? "",
          `kind=${symbol.kind}`,
          `exported=${symbol.exported ? "yes" : "no"}`,
        ]
          .filter(Boolean)
          .join("\n");
        const id = `symbol:${file.path}:${symbol.kind}:${symbol.name}:${symbol.startLine}`;
        const chunk: RagChunk = {
          id,
          sourceKind: "symbol",
          path: file.path,
          title: `${symbol.kind} ${symbol.name}`,
          text: body,
          tokenCount: estimateTokens(body),
          mtimeMs: file.fingerprint.mtimeMs,
          symbolName: symbol.name,
          language: file.language,
        };
        this.chunks.set(id, chunk);

        if (symbol.docComment && symbol.docComment.trim()) {
          const docId = `doc_comment:${file.path}:${symbol.name}:${symbol.startLine}`;
          const docChunk: RagChunk = {
            id: docId,
            sourceKind: "doc_comment",
            path: file.path,
            title: `docs for ${symbol.name}`,
            text: symbol.docComment,
            tokenCount: estimateTokens(symbol.docComment),
            mtimeMs: file.fingerprint.mtimeMs,
            symbolName: symbol.name,
            language: file.language,
          };
          this.chunks.set(docId, docChunk);
        }
      }
    }

    for (const commit of collectGitCommits(this.root, this.gitLogLimit)) {
      this.chunks.set(commit.id, commit);
    }

    for (const doc of collectRepoDocs(this.root)) {
      this.chunks.set(doc.id, doc);
    }

    for (const err of retainedErrors) {
      this.chunks.set(err.id, err);
    }

    this.persist();
    return this.stats();
  }

  stats(): HybridRagIndexStats {
    const all = [...this.chunks.values()];
    return {
      symbols: all.filter((c) => c.sourceKind === "symbol").length,
      gitCommits: all.filter((c) => c.sourceKind === "git_commit").length,
      repoDocs: all.filter((c) => c.sourceKind === "repo_doc").length,
      errorSnapshots: all.filter((c) => c.sourceKind === "error_snapshot")
        .length,
      persistedPath: this.indexPath,
    };
  }

  /**
   * Two-stage retrieval:
   * 1) BM25 + char/token n-gram cosine + symbol-name exact/prefix boost
   * 2) 1-hop dependency expansion + freshness/path rerank within maxTokenBudget
   */
  query(text: string, opts: RagQueryOptions = {}): RagHit[] {
    const limit = opts.limit ?? 8;
    const budget = opts.maxTokenBudget ?? 1200;
    const allowed = opts.includeSourceKinds
      ? new Set(opts.includeSourceKinds)
      : null;

    const corpus = [...this.chunks.values()].filter((chunk) =>
      allowed ? allowed.has(chunk.sourceKind) : true,
    );
    if (corpus.length === 0 || !text.trim()) return [];

    const queryTokens = tokenize(text);
    const df = documentFrequency(corpus);
    const stage1: RagHit[] = [];

    for (const chunk of corpus) {
      const docTokens = tokenize(`${chunk.title}\n${chunk.text}\n${chunk.path}`);
      const bm25 = bm25Score(queryTokens, docTokens, corpus.length, df);
      const cosine =
        ngramCosine(text, `${chunk.title} ${chunk.text}`) * 0.55 +
        tokenCosine(queryTokens, docTokens) * 0.45;
      let boost = 0;
      const reasons: string[] = [];
      if (bm25 > 0) reasons.push(`bm25=${bm25.toFixed(3)}`);
      if (cosine > 0) reasons.push(`sim=${cosine.toFixed(3)}`);

      if (chunk.symbolName) {
        const q = text.trim();
        if (chunk.symbolName === q || chunk.symbolName.toLowerCase() === q.toLowerCase()) {
          boost += 4;
          reasons.push("symbol-exact");
        } else if (
          chunk.symbolName.toLowerCase().startsWith(q.toLowerCase()) ||
          q.toLowerCase().startsWith(chunk.symbolName.toLowerCase())
        ) {
          boost += 2;
          reasons.push("symbol-prefix");
        }
      }

      const score = bm25 * 1.4 + cosine * 2.0 + boost;
      if (score <= 0) continue;
      stage1.push({ chunk, score, stage: 1, reasons });
    }

    stage1.sort((a, b) => b.score - a.score);
    const top = stage1.slice(0, Math.max(limit * 3, 12));

    // Stage 2: expand via 1-hop dependency graph for top source hits.
    const expanded = new Map<string, RagHit>();
    for (const hit of top) {
      expanded.set(hit.chunk.id, hit);
      if (
        hit.chunk.sourceKind !== "symbol" &&
        hit.chunk.sourceKind !== "doc_comment"
      ) {
        continue;
      }
      const deps = [
        ...this.graph.getDependencies(hit.chunk.path),
        ...this.graph.getImporters(hit.chunk.path),
      ];
      for (const depPath of deps) {
        const depFile = this.graph.getFile(depPath);
        if (!depFile) continue;
        for (const symbol of depFile.symbols) {
          if (
            symbol.kind !== "interface" &&
            symbol.kind !== "type" &&
            symbol.kind !== "struct" &&
            symbol.kind !== "trait" &&
            symbol.kind !== "class"
          ) {
            continue;
          }
          const id = `symbol:${depFile.path}:${symbol.kind}:${symbol.name}:${symbol.startLine}`;
          const existingChunk = this.chunks.get(id);
          if (!existingChunk) continue;
          if (expanded.has(id)) continue;
          const reasons = [
            `graph-expand-from:${hit.chunk.path}`,
            `via:${symbol.kind}`,
          ];
          expanded.set(id, {
            chunk: existingChunk,
            score: hit.score * 0.72,
            stage: 2,
            reasons,
          });
        }
      }
    }

    const now = Date.now();
    const reranked = [...expanded.values()].map((hit) => {
      const freshness =
        hit.chunk.mtimeMs > 0
          ? 1 / (1 + Math.max(0, now - hit.chunk.mtimeMs) / (1000 * 60 * 60 * 24 * 30))
          : 0;
      let pathBoost = 0;
      if (opts.pathHint) {
        const hint = normalizeRel(opts.pathHint);
        if (hit.chunk.path === hint) pathBoost = 1.5;
        else if (
          hit.chunk.path.startsWith(hint) ||
          hint.startsWith(dirname(hit.chunk.path))
        ) {
          pathBoost = 0.75;
        }
      }
      const score = hit.score + freshness * 0.4 + pathBoost;
      const reasons = [...hit.reasons];
      if (freshness > 0.2) reasons.push(`fresh=${freshness.toFixed(2)}`);
      if (pathBoost > 0) reasons.push("path-relevance");
      return { ...hit, score, reasons } satisfies RagHit;
    });

    reranked.sort((a, b) => b.score - a.score);

    const selected: RagHit[] = [];
    let used = 0;
    for (const hit of reranked) {
      if (selected.length >= limit) break;
      const cost = Math.max(1, hit.chunk.tokenCount);
      if (used + cost > budget && selected.length > 0) continue;
      if (used + cost > budget && selected.length === 0) {
        // Always return at least one truncated hit if budget is tiny.
        selected.push({
          ...hit,
          chunk: {
            ...hit.chunk,
            text: truncateToTokens(hit.chunk.text, budget),
            tokenCount: Math.min(hit.chunk.tokenCount, budget),
          },
        });
        used = budget;
        break;
      }
      selected.push(hit);
      used += cost;
    }
    return selected;
  }

  private load(): void {
    if (this.preferSqlite) {
      const fromSqlite = this.tryLoadSqlite();
      if (fromSqlite) {
        this.chunks = new Map(fromSqlite.map((c) => [c.id, c]));
        return;
      }
    }
    if (!existsSync(this.indexPath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.indexPath, "utf8")) as PersistedIndex;
      if (raw.version !== 1 || !Array.isArray(raw.chunks)) return;
      this.chunks = new Map(raw.chunks.map((c) => [c.id, c]));
    } catch {
      this.chunks = new Map();
    }
  }

  private persist(): void {
    const payload: PersistedIndex = {
      version: 1,
      updatedAt: new Date().toISOString(),
      chunks: this.listChunks(),
    };
    mkdirSync(dirname(this.indexPath), { recursive: true });
    writeFileSync(this.indexPath, JSON.stringify(payload, null, 2), "utf8");
    if (this.preferSqlite) {
      this.tryPersistSqlite(payload.chunks);
    }
  }

  private tryLoadSqlite(): RagChunk[] | null {
    try {
      const sqlite = require("node:sqlite") as SqliteModule;
      this.sqliteAvailable = true;
      const dbPath = this.indexPath.replace(/\.json$/u, ".sqlite");
      if (!existsSync(dbPath)) return null;
      const db = new sqlite.DatabaseSync(dbPath);
      db.exec(
        "CREATE TABLE IF NOT EXISTS chunks (id TEXT PRIMARY KEY, payload TEXT NOT NULL)",
      );
      const rows = db.prepare("SELECT payload FROM chunks").all();
      db.close();
      return rows.map((row) => JSON.parse(String(row.payload)) as RagChunk);
    } catch {
      this.sqliteAvailable = false;
      return null;
    }
  }

  private tryPersistSqlite(chunks: RagChunk[]): void {
    try {
      const sqlite = require("node:sqlite") as SqliteModule;
      this.sqliteAvailable = true;
      const dbPath = this.indexPath.replace(/\.json$/u, ".sqlite");
      mkdirSync(dirname(dbPath), { recursive: true });
      const db = new sqlite.DatabaseSync(dbPath);
      db.exec(
        "CREATE TABLE IF NOT EXISTS chunks (id TEXT PRIMARY KEY, payload TEXT NOT NULL)",
      );
      db.exec("DELETE FROM chunks");
      const stmt = db.prepare(
        "INSERT INTO chunks (id, payload) VALUES (?, ?)",
      );
      for (const chunk of chunks) {
        stmt.run(chunk.id, JSON.stringify(chunk));
      }
      db.close();
    } catch {
      this.sqliteAvailable = false;
    }
  }

  /** Test helper — whether the last sqlite attempt succeeded. */
  isSqliteAvailable(): boolean | null {
    return this.sqliteAvailable;
  }
}

export function estimateTokens(text: string): number {
  const parts = text.trim().split(/[\s/\\.,;:!?()[\]{}"'`]+/u).filter(Boolean);
  return Math.max(1, parts.length);
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/iu)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
}

function documentFrequency(corpus: RagChunk[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const chunk of corpus) {
    const seen = new Set(tokenize(`${chunk.title}\n${chunk.text}`));
    for (const token of seen) {
      df.set(token, (df.get(token) ?? 0) + 1);
    }
  }
  return df;
}

function bm25Score(
  query: string[],
  doc: string[],
  nDocs: number,
  df: Map<string, number>,
): number {
  if (query.length === 0 || doc.length === 0) return 0;
  const k1 = 1.2;
  const b = 0.75;
  const avgLen = 64;
  const tf = new Map<string, number>();
  for (const token of doc) tf.set(token, (tf.get(token) ?? 0) + 1);
  let score = 0;
  const uniqueQuery = [...new Set(query)];
  for (const term of uniqueQuery) {
    const f = tf.get(term) ?? 0;
    if (f === 0) continue;
    const n = df.get(term) ?? 0;
    const idf = Math.log(1 + (nDocs - n + 0.5) / (n + 0.5));
    const denom = f + k1 * (1 - b + (b * doc.length) / avgLen);
    score += idf * ((f * (k1 + 1)) / denom);
  }
  return score;
}

function tokenCosine(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const av = new Map<string, number>();
  const bv = new Map<string, number>();
  for (const t of a) av.set(t, (av.get(t) ?? 0) + 1);
  for (const t of b) bv.set(t, (bv.get(t) ?? 0) + 1);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, v] of av) {
    na += v * v;
    dot += v * (bv.get(k) ?? 0);
  }
  for (const v of bv.values()) nb += v * v;
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function charNgrams(text: string, n = 3): Map<string, number> {
  const norm = text.toLowerCase().replace(/\s+/gu, " ");
  const map = new Map<string, number>();
  if (norm.length < n) {
    if (norm) map.set(norm, 1);
    return map;
  }
  for (let i = 0; i <= norm.length - n; i += 1) {
    const gram = norm.slice(i, i + n);
    map.set(gram, (map.get(gram) ?? 0) + 1);
  }
  return map;
}

function ngramCosine(a: string, b: string): number {
  const av = charNgrams(a);
  const bv = charNgrams(b);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, v] of av) {
    na += v * v;
    dot += v * (bv.get(k) ?? 0);
  }
  for (const v of bv.values()) nb += v * v;
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function truncateToTokens(text: string, budget: number): string {
  const parts = text.split(/(\s+)/u);
  const out: string[] = [];
  let used = 0;
  for (const part of parts) {
    const cost = part.trim() ? 1 : 0;
    if (used + cost > budget) break;
    out.push(part);
    used += cost;
  }
  return out.join("").trim();
}

function collectGitCommits(root: string, limit: number): RagChunk[] {
  try {
    const result = spawnSync(
      "git",
      ["-C", root, "log", `-n`, String(limit), "--stat", "--format=COMMIT:%H%n%s%n%b%n---"],
      { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
    );
    if (result.status !== 0 || !result.stdout) return [];
    const chunks: RagChunk[] = [];
    const blocks = result.stdout.split(/^COMMIT:/mu).filter(Boolean);
    for (const block of blocks) {
      const lines = block.split(/\r?\n/u);
      const hash = (lines[0] ?? "").trim();
      if (!hash) continue;
      const subject = (lines[1] ?? "").trim();
      const body = lines.slice(2).join("\n").trim();
      const text = `${subject}\n${body}`.trim();
      chunks.push({
        id: `git:${hash}`,
        sourceKind: "git_commit",
        path: `git/${hash.slice(0, 12)}`,
        title: subject || hash.slice(0, 12),
        text,
        tokenCount: estimateTokens(text),
        mtimeMs: 0,
        metadata: { commit: hash },
      });
    }
    return chunks;
  } catch {
    return [];
  }
}

function collectRepoDocs(root: string): RagChunk[] {
  const out: RagChunk[] = [];
  const visit = (absDir: string, depth: number): void => {
    if (depth > 6) return;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const abs = join(absDir, entry.name);
      const rel = normalizeRel(relative(root, abs));
      if (entry.isDirectory()) {
        if (entry.name === "docs" || depth === 0) visit(abs, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      const inDocs = rel.startsWith("docs/") && lower.endsWith(".md");
      if (!DOC_FILE_RE.test(entry.name) && !inDocs) continue;
      try {
        const st = statSync(abs);
        const text = readFileSync(abs, "utf8");
        out.push({
          id: `doc:${rel}`,
          sourceKind: "repo_doc",
          path: rel,
          title: entry.name,
          text,
          tokenCount: estimateTokens(text),
          mtimeMs: Math.trunc(st.mtimeMs),
          language: "unknown" satisfies SupportedLanguage as SupportedLanguage,
        });
      } catch {
        // skip unreadable
      }
    }
  };
  visit(root, 0);
  // Always walk docs/ even if not reached from depth-0 filter above.
  const docsDir = join(root, "docs");
  if (existsSync(docsDir)) visit(docsDir, 1);
  return out;
}

export type { RagSourceKind };
