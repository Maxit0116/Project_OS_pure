/**
 * Structured context compaction models for long-running AgentToolLoop (AG-05).
 */

import type { AgentLoopMessage } from "../types.js";
import type { TaskPlan } from "../planning/types.js";

/** Lightweight plan snapshot embedded in compaction summaries. */
export interface TaskPlanSnapshot {
  id: string;
  goal: string;
  version: number;
  constraints: string[];
  subtasks: Array<{
    id: string;
    title: string;
    status: string;
    attempts: number;
    dependsOn: string[];
  }>;
}

export interface ArtifactPointer {
  /** Stable id for the dropped raw payload (tool log, large stdout, etc.). */
  id: string;
  kind: "tool_log" | "file_diff" | "test_output" | "other";
  /** Human label (tool name, path, …). */
  label: string;
  /** Optional external storage URI / path the loop can reload later. */
  uri?: string;
  /** Char / estimated-token size of the dropped content. */
  originalChars: number;
  estimatedTokens: number;
  turnIndex: number;
  preview: string;
}

export interface CompactedSessionSummary {
  goal: string;
  constraints: string[];
  taskPlan?: TaskPlanSnapshot;
  modifiedFiles: string[];
  keyDecisions: string[];
  latestErrors: string[];
  latestTestOutput?: string;
  artifactPointers: ArtifactPointer[];
  /** Inclusive turn indices that were folded into this summary (0-based message groups optional). */
  compactedTurnRange: { from: number; to: number };
  compactedAt: string;
  tokenEstimateBefore: number;
  tokenEstimateAfter: number;
  /** How many prior compaction generations this summary absorbs. */
  generation: number;
}

export interface CompactionTurn {
  /** Monotonic turn number (1-based preferred; 0 allowed for preamble). */
  turn: number;
  role: AgentLoopMessage["role"] | "assistant_tools" | "system_summary";
  content: string;
  isError?: boolean;
  toolName?: string;
  /** Paths touched in this turn (edits / reads that matter). */
  modifiedFiles?: string[];
  /** Structured decisions / notes. */
  decisions?: string[];
}

export interface CompactionSessionState {
  goal: string;
  constraints?: string[];
  taskPlan?: TaskPlan | TaskPlanSnapshot | null;
  turns: CompactionTurn[];
  /** Prior summaries already applied (oldest first). */
  priorSummaries?: CompactedSessionSummary[];
}

export interface TokenBudgetConfig {
  /** Model / session context window in tokens. */
  contextWindowTokens: number;
  /** Fraction of the window that triggers compaction (default 0.7). */
  thresholdRatio: number;
  /** Keep this many most-recent turns verbatim. */
  keepRecentTurns: number;
  /** Max chars kept in each artifact preview. */
  artifactPreviewChars: number;
  /** Max chars for latest error / test snippets. */
  errorSnippetChars: number;
  /** Soft cap on summary token estimate after compaction. */
  maxSummaryTokens: number;
}

export const DEFAULT_TOKEN_BUDGET: TokenBudgetConfig = {
  contextWindowTokens: 128_000,
  thresholdRatio: 0.7,
  keepRecentTurns: 6,
  artifactPreviewChars: 240,
  errorSnippetChars: 800,
  maxSummaryTokens: 4_000,
};

export interface TokenEstimate {
  totalTokens: number;
  thresholdTokens: number;
  ratioUsed: number;
  exceedsThreshold: boolean;
  byTurn: Array<{ turn: number; tokens: number }>;
}

export interface CompactionResult {
  compacted: boolean;
  reason: string;
  summary: CompactedSessionSummary | null;
  /** Messages / turns to feed the model after compaction. */
  retainedTurns: CompactionTurn[];
  /** Estimate for retainedTurns + summary text. */
  tokenEstimate: TokenEstimate;
  /** Full rebuilt session state suitable for the next loop iteration. */
  nextState: CompactionSessionState;
}

export type LlmSummarizer = (input: {
  goal: string;
  constraints: string[];
  olderTurns: CompactionTurn[];
  taskPlan?: TaskPlanSnapshot;
  modifiedFiles: string[];
  latestErrors: string[];
}) => Promise<string> | string;

export interface CompactOptions {
  budget?: Partial<TokenBudgetConfig>;
  /** Force compaction even below threshold. */
  force?: boolean;
  now?: string;
  /** Optional LLM-assisted narrative; deterministic fields still win for structure. */
  llmSummarizer?: LlmSummarizer;
  /** Offline / test mode: never call llmSummarizer (default false). */
  offline?: boolean;
  /** Custom id factory for artifact pointers. */
  artifactIdFactory?: () => string;
}
