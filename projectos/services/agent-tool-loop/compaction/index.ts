/**
 * AG-05 structured context compaction for long-running AgentToolLoop sessions.
 */

export {
  ContextCompactionEngine,
  compactSession,
  compactSessionSync,
  buildDeterministicSummary,
} from "./compactor.js";
export {
  estimateTokensFromText,
  estimateTurnTokens,
  estimateSessionTokens,
  mergeBudget,
  thresholdTokens,
  summaryToPromptText,
} from "./token-budget.js";
export { DEFAULT_TOKEN_BUDGET } from "./types.js";
export type {
  TaskPlanSnapshot,
  ArtifactPointer,
  CompactedSessionSummary,
  CompactionTurn,
  CompactionSessionState,
  TokenBudgetConfig,
  TokenEstimate,
  CompactionResult,
  LlmSummarizer,
  CompactOptions,
} from "./types.js";
