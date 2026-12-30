/**
 * AG-10 semantic context injection + live planning/compaction hook helpers.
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
