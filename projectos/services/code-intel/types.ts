/**
 * Shared contracts for Milestone X1-A code intelligence:
 * incremental multi-language symbol graph, hybrid RAG index, and lazy LSP pool.
 */

export type SymbolKind =
  | "function"
  | "class"
  | "interface"
  | "type"
  | "method"
  | "struct"
  | "trait"
  | "const";

export type SupportedLanguage =
  | "typescript"
  | "javascript"
  | "python"
  | "go"
  | "rust"
  | "java"
  | "cpp"
  | "csharp"
  | "c"
  | "php"
  | "swift"
  | "unknown";

/** Warm LSP pool languages. C shares `cpp` (clangd); JS shares `typescript`. */
export type LspLanguageId =
  | "typescript"
  | "python"
  | "go"
  | "rust"
  | "java"
  | "cpp"
  | "csharp"
  | "php"
  | "swift";

export interface CodeSymbol {
  kind: SymbolKind;
  name: string;
  exported: boolean;
  startLine: number;
  endLine: number;
  signature: string;
  /** Repo-relative path using forward slashes. */
  path: string;
  language: SupportedLanguage;
  /** Leading doc comment when present. */
  docComment?: string;
  /** Base types / classes this symbol extends (unresolved names). */
  extendsNames?: string[];
  /** Interfaces / traits this symbol implements (unresolved names). */
  implementsNames?: string[];
}

export interface ImportRecord {
  /** Raw import/require/specifier text as written in source. */
  specifier: string;
  /** Repo-relative resolved path when resolvable inside the workspace. */
  resolvedPath?: string;
  /** True for `export … from` / star re-export edges. */
  isReexport?: boolean;
  /** True specifically for `export * from "…"`. */
  isStarExport?: boolean;
  /** Named symbols forwarded by `export { a, b } from "…"`. */
  exportedNames?: string[];
}

/** Cross-file type / re-export relation used by impact ranking. */
export type SymbolRelationKind =
  | "extends"
  | "implements"
  | "type_ref"
  | "reexport";

export interface SymbolRelationEdge {
  fromPath: string;
  fromName: string;
  toName: string;
  /** Repo-relative definition path when resolved inside the workspace. */
  toPath?: string;
  kind: SymbolRelationKind;
}

export interface RankedImpactOptions {
  /** Hard cap on returned files (default 12). */
  maxFiles?: number;
  /** Soft token budget across returned file summaries (default 800). */
  maxTokens?: number;
}

export interface RankedImpactedFile {
  path: string;
  /** Call-graph / dependency hop distance from the target (0 = self). */
  distance: number;
  role: "self" | "caller" | "callee" | "type" | "reexport";
  tokenEstimate: number;
  reasons: string[];
}

export interface FileFingerprint {
  mtimeMs: number;
  sha256: string;
}

export interface FileSymbolRecord {
  path: string;
  language: SupportedLanguage;
  fingerprint: FileFingerprint;
  symbols: CodeSymbol[];
  imports: ImportRecord[];
  exports: string[];
}

export interface SymbolReference {
  path: string;
  name: string;
  line: number;
  /** True when this occurrence is a definition site. */
  isDefinition: boolean;
}

export interface SymbolGraphIndexStats {
  scanned: number;
  indexed: number;
  skippedUnchanged: number;
  pruned: number;
  errors: number;
}

/**
 * Optional external grammar plugin slot. Implementations may replace the
 * built-in structural extractors for Python / Go / Rust / Java / C / C++ /
 * C# / PHP / Swift without changing the SymbolGraph public API.
 */
export interface TreeSitterAdapter {
  readonly id: string;
  supports(language: SupportedLanguage): boolean;
  extract(input: {
    path: string;
    source: string;
    language: SupportedLanguage;
  }): {
    symbols: Omit<CodeSymbol, "path" | "language">[];
    imports: ImportRecord[];
    exports: string[];
  };
}

export type RagSourceKind =
  | "symbol"
  | "doc_comment"
  | "git_commit"
  | "repo_doc"
  | "error_snapshot";

export interface RagChunk {
  id: string;
  sourceKind: RagSourceKind;
  /** Repo-relative path, commit hash, or synthetic id. */
  path: string;
  title: string;
  text: string;
  /** Approximate token count (whitespace / punctuation split). */
  tokenCount: number;
  mtimeMs: number;
  /** Symbol name when sourceKind is symbol / doc_comment. */
  symbolName?: string;
  language?: SupportedLanguage;
  metadata?: Record<string, string>;
}

export interface RagQueryOptions {
  limit?: number;
  maxTokenBudget?: number;
  /** Prefer hits whose path shares a prefix with this hint. */
  pathHint?: string;
  includeSourceKinds?: RagSourceKind[];
}

export interface RagHit {
  chunk: RagChunk;
  score: number;
  stage: 1 | 2;
  reasons: string[];
}

export interface HybridRagIndexStats {
  symbols: number;
  gitCommits: number;
  repoDocs: number;
  errorSnapshots: number;
  persistedPath: string;
}

export interface ErrorSnapshotInput {
  id?: string;
  title: string;
  text: string;
  path?: string;
  metadata?: Record<string, string>;
}

export interface LspPosition {
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export interface LspLocation {
  path: string;
  range: LspRange;
  name?: string;
}

export interface LspDiagnostic {
  path: string;
  range: LspRange;
  severity: "error" | "warning" | "information" | "hint";
  message: string;
  source?: string;
  code?: string | number;
}

export interface LspQueryResult<T> {
  ok: boolean;
  language: LspLanguageId | "unknown";
  fallbackUsed: boolean;
  result: T;
  error?: string;
}

export interface LspServerStatus {
  language: LspLanguageId;
  state: "idle" | "starting" | "ready" | "stopping" | "missing" | "error";
  pid?: number;
  lastUsedAt?: number;
  requestCount: number;
  binary: string;
  lastError?: string;
}

export interface LspPoolStatus {
  servers: LspServerStatus[];
  idleTimeoutMs: number;
  requestTimeoutMs: number;
  /** Hard cap on simultaneously ready/starting language servers. */
  maxConcurrentServers: number;
  /** Currently ready or starting servers. */
  activeCount: number;
}

export interface LspServerSpec {
  language: LspLanguageId;
  command: string;
  args: string[];
  /** Alternate binaries probed when the primary command is missing. */
  alternateCommands?: readonly { command: string; args: string[] }[];
}

export interface LspPoolOptions {
  workspaceRoot: string;
  symbolGraph?: import("./symbol-graph.js").SymbolGraph;
  idleTimeoutMs?: number;
  requestTimeoutMs?: number;
  /**
   * Maximum simultaneously ready/starting servers (LRU eviction when exceeded).
   * Default 2.
   */
  maxConcurrentServers?: number;
  /**
   * Base crash backoff in ms (doubles per consecutive crash, capped).
   * Default 1000.
   */
  crashBackoffMs?: number;
  /**
   * Injected spawn for tests. When omitted, uses `child_process.spawn`.
   * Return `null` to simulate a missing binary.
   */
  spawnServer?: (
    language: LspLanguageId,
    command: string,
    args: string[],
    cwd: string,
  ) => import("node:child_process").ChildProcess | null;
  /** Override binary lookup (tests / custom installs). */
  resolveBinary?: (language: LspLanguageId) => string | null;
}
