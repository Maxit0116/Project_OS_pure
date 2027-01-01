/**
 * Milestone X1-A / X10-B / X11-C public entry: multi-language symbol graph,
 * hybrid RAG index, lazy LSP pool, impact-cone test selection, dependency
 * signature lookup, persistent incremental symbol cache, and monorepo path
 * alias resolution.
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
  clearMonorepoAliasCache,
  fingerprintFile,
  languageForPath,
  normalizeRel,
  type SymbolGraphOptions,
  type SymbolGraphSnapshot,
} from "./symbol-graph.js";

export {
  loadMonorepoAliasIndex,
  matchTsPathPattern,
  resolveMonorepoAlias,
  type CargoPackageRoot,
  type GoModuleRoot,
  type MonorepoAliasIndex,
  type TsPathMapping,
} from "./monorepo-path-aliases.js";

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

export {
  isTestFile,
  selectImpactedTests,
  type ImpactConeOptions,
  type ImpactConeResult,
  type ImpactedTestFile,
  type ReverseAdjacencyMap,
} from "./impact-cone-test-selector.js";

export {
  estimateSignatureTokens,
  extractDtsSignatures,
  lookupDependencySignature,
  parseDiagnosticQuery,
  type DependencySignatureLookupOptions,
  type DependencySignatureLookupResult,
  type SignatureLookupSourceKind,
  type SignatureSnippet,
} from "./dependency-signature-lookup.js";

export {
  IncrementalSymbolCache,
  buildStatFingerprints,
  warmReloadSymbolGraph,
  type FileStatFingerprint,
  type IncrementalSymbolCacheOptions,
  type IncrementalSyncStats,
  type PersistedSymbolGraphCache,
} from "./incremental-symbol-cache.js";
