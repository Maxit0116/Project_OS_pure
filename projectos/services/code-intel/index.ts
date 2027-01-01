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
  LSP_POOL_LANGUAGES,
  LspPool,
  lspLanguageForPath,
} from "./lsp-pool.js";

export {
  ALL_SOURCE_EXTENSIONS,
  LANGUAGE_REGISTRY,
  X8D_NEW_LANGUAGES,
  detectLanguagesFromFilenames,
  languageForExtension,
  languageForSourcePath,
  languageRegistryEntry,
  languageServerSpecsFromRegistry,
  lspLanguageForSupported,
  recommendCommandsForMarkers,
  type LanguageCommandHints,
  type LanguageRegistryEntry,
  type LspBinaryCandidate,
} from "./language-registry.js";

export {
  formatDiagnosticsSummary,
  normalizeDiagnosticFilePath,
  parseVerificationDiagnostics,
  stripAnsi,
  type DiagnosticSeverity,
  type DiagnosticsSummary,
  type ParseVerificationDiagnosticsOptions,
  type StructuredDiagnostic,
  type SupportedLanguageId,
} from "./verification-diagnostics.js";
