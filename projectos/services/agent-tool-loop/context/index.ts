/**
 * AG-10 semantic context injection + live planning/compaction hook helpers.
 * V27 Track A: KV-cache-safe long-horizon stale tool-output compaction.
 */

export {
  buildRepoMap,
  repoMapToPromptBlock,
  DEFAULT_REPO_MAP_MAX_TOKENS,
} from "./repo-map.js";
export type {
  RepoMapOptions,
  RepoMapFileEntry,
  RepoMapResult,
} from "./repo-map.js";

export {
  createCodeGraphContextTools,
  CODE_GRAPH_CONTEXT_TOOL_NAMES,
} from "./code-graph-tools.js";
export type {
  CodeGraphContextToolName,
  CodeGraphContextToolOptions,
  SymbolReferenceHit,
  SymbolReferencesResult,
  ImpactSubgraphNode,
  ImpactSubgraphEdge,
  ImpactSubgraphResult,
} from "./code-graph-tools.js";

export {
  resolveLoopHooks,
  createPlanningHook,
  createCompactionHook,
  createCodeGraphHookTools,
  buildInjectedRepoMap,
  appendRepoMapToSystemPrompt,
  appendTurnToCompactionState,
  applyCompactionToMessages,
  planEventToLoopEvent,
} from "./loop-hooks.js";
export type {
  PlanningHookConfig,
  CompactionHookConfig,
  RepoMapHookConfig,
  CodeGraphToolsHookConfig,
  ResolvedLoopHooks,
} from "./loop-hooks.js";

export {
  ContextCompactor,
  compactStaleToolOutputs,
  maybeCompactLongHorizonContext,
  resolveLongHorizonCompactionConfig,
  estimateMessagesTokens as estimateLongHorizonMessagesTokens,
  estimateTokensFromText as estimateLongHorizonTokensFromText,
  buildStaleToolOutputStub,
  shouldTriggerLongHorizonCompaction,
  segmentTurnsAfterPrefix as segmentLongHorizonTurns,
  COMPACTABLE_READ_TOOLS,
  PRESERVE_EDIT_TOOLS,
  LONG_HORIZON_IMMUTABLE_PREFIX,
  DEFAULT_LONG_HORIZON_COMPACTION,
} from "./compactor.js";
export type {
  LongHorizonCompactionConfig,
  ResolvedLongHorizonCompactionConfig,
  LongHorizonCompactionResult,
} from "./compactor.js";
