/**
 * Milestone X1-A public entry: multi-language symbol graph, hybrid RAG index,
 * and lazy LSP pool.
 */

export type {
  CodeSymbol,
  ErrorSnapshotInput,
  FileFingerprint,
  FileSymbolRecord,
  HybridRagIndexStats,
  ImportRecord,
  LspDiagnostic,
  LspLanguageId,
  LspLocation,
  LspPoolOptions,
  LspPoolStatus,
  LspPosition,
  LspQueryResult,
  LspRange,
  LspServerStatus,
  RagChunk,
  RagHit,
  RagQueryOptions,
  RagSourceKind,
  SupportedLanguage,
  SymbolGraphIndexStats,
  SymbolKind,
  SymbolReference,
  TreeSitterAdapter,
} from "./types.js";

export {
  SymbolGraph,
  fingerprintFile,
  languageForPath,
  normalizeRel,
  type SymbolGraphOptions,
} from "./symbol-graph.js";

export {
  HybridRagIndex,
  estimateTokens,
  tokenize,
  type HybridRagIndexOptions,
} from "./hybrid-rag-index.js";

export { LspPool, lspLanguageForPath } from "./lsp-pool.js";
