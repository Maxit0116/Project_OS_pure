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
  LspServerSpec,
  LspServerStatus,
  RankedImpactOptions,
  RankedImpactedFile,
  RagChunk,
  RagHit,
  RagQueryOptions,
  RagSourceKind,
  SupportedLanguage,
  SymbolGraphIndexStats,
  SymbolKind,
  SymbolReference,
  SymbolRelationEdge,
  SymbolRelationKind,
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

export {
  LANGUAGE_SERVER_SPECS,
  LspPool,
  lspLanguageForPath,
} from "./lsp-pool.js";
