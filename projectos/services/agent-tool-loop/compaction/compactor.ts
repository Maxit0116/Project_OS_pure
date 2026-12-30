/**
 * Structured context compaction engine for long-running AgentToolLoop (AG-05).
 *
 * Deterministic offline path is the default; an optional LLM summarizer may
 * enrich keyDecisions without replacing structured fields.
 */

import type { TaskPlan } from "../planning/types.js";
import {
  estimateSessionTokens,
  estimateTokensFromText,
  mergeBudget,
  summaryToPromptText,
} from "./token-budget.js";
import type {
  ArtifactPointer,
  CompactedSessionSummary,
  CompactionResult,
  CompactionSessionState,
  CompactionTurn,
  CompactOptions,
  TaskPlanSnapshot,
  TokenBudgetConfig,
} from "./types.js";

function nowIso(now?: string): string {
  return now ?? new Date().toISOString();
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function toPlanSnapshot(
  plan: TaskPlan | TaskPlanSnapshot | null | undefined,
): TaskPlanSnapshot | undefined {
  if (!plan) return undefined;
  return {
    id: plan.id,
    goal: plan.goal,
    version: plan.version,
    constraints: [...plan.constraints],
    subtasks: plan.subtasks.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      attempts: "attempts" in s ? s.attempts : 0,
      dependsOn: [...s.dependsOn],
    })),
  };
}

function isTestLike(turn: CompactionTurn): boolean {
  const hay = `${turn.toolName ?? ""} ${turn.content}`.toLowerCase();
  return (
    /\b(test|vitest|jest|pytest|npm test|failing|assertion)\b/.test(hay) ||
    turn.content.includes("FAIL") ||
    turn.content.includes("PASS")
  );
}

function collectModifiedFiles(
  turns: readonly CompactionTurn[],
  prior?: readonly CompactedSessionSummary[],
): string[] {
  const set = new Set<string>();
  if (prior) {
    for (const summary of prior) {
      for (const path of summary.modifiedFiles) set.add(path);
    }
  }
  for (const turn of turns) {
    for (const path of turn.modifiedFiles ?? []) set.add(path);
    // Heuristic: extract workspace-ish paths from edit/patch content.
    const matches = turn.content.match(
      /(?:^|\s)((?:src|projectos|docs|apps)\/[\w./-]+\.[A-Za-z0-9]{1,12})/g,
    );
    if (matches) {
      for (const raw of matches) {
        set.add(raw.trim());
      }
    }
  }
  return [...set].sort();
}

function collectDecisions(
  turns: readonly CompactionTurn[],
  prior?: readonly CompactedSessionSummary[],
  budget?: TokenBudgetConfig,
): string[] {
  const max = budget?.errorSnippetChars ?? 800;
  const out: string[] = [];
  if (prior) {
    for (const summary of prior) {
      for (const d of summary.keyDecisions) out.push(d);
    }
  }
  for (const turn of turns) {
    for (const d of turn.decisions ?? []) {
      out.push(clip(d, max));
    }
    if (turn.role === "assistant" || turn.role === "assistant_tools") {
      const trimmed = turn.content.trim();
      if (
        trimmed.length > 0 &&
        trimmed.length <= max &&
        !turn.toolName &&
        /(?:decid|will|plan|instead|chose|switch)/i.test(trimmed)
      ) {
        out.push(clip(trimmed, max));
      }
    }
  }
  // Dedupe while preserving order; keep last ~24.
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const item of out) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped.slice(-24);
}

function collectErrors(
  turns: readonly CompactionTurn[],
  prior?: readonly CompactedSessionSummary[],
  budget?: TokenBudgetConfig,
): string[] {
  const max = budget?.errorSnippetChars ?? 800;
  const out: string[] = [];
  if (prior) {
    for (const summary of prior) {
      for (const e of summary.latestErrors) out.push(e);
    }
  }
  for (const turn of turns) {
    if (turn.isError || /error|failed|exception|traceback/i.test(turn.content)) {
      out.push(clip(turn.content.replace(/\s+/g, " ").trim(), max));
    }
  }
  return out.slice(-8);
}

function latestTestOutput(
  turns: readonly CompactionTurn[],
  prior?: readonly CompactedSessionSummary[],
  budget?: TokenBudgetConfig,
): string | undefined {
  const max = budget?.errorSnippetChars ?? 800;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]!;
    if (isTestLike(turn)) {
      return clip(turn.content, max);
    }
  }
  if (prior) {
    for (let i = prior.length - 1; i >= 0; i -= 1) {
      const s = prior[i]!;
      if (s.latestTestOutput) return s.latestTestOutput;
    }
  }
  return undefined;
}

function buildArtifactPointers(
  older: readonly CompactionTurn[],
  budget: TokenBudgetConfig,
  idFactory: () => string,
): ArtifactPointer[] {
  const pointers: ArtifactPointer[] = [];
  for (const turn of older) {
    const tokens = estimateTokensFromText(turn.content);
    // Only pointerize bulky tool / error payloads.
    if (tokens < 80 && !turn.toolName) continue;
    const kind: ArtifactPointer["kind"] = turn.isError
      ? "test_output"
      : turn.toolName
        ? "tool_log"
        : isTestLike(turn)
          ? "test_output"
          : "other";
    pointers.push({
      id: idFactory(),
      kind,
      label: turn.toolName ?? `${turn.role}:turn_${turn.turn}`,
      originalChars: turn.content.length,
      estimatedTokens: tokens,
      turnIndex: turn.turn,
      preview: clip(turn.content.replace(/\s+/g, " ").trim(), budget.artifactPreviewChars),
    });
  }
  return pointers;
}

function mergePriorPointers(
  prior: readonly CompactedSessionSummary[] | undefined,
  fresh: ArtifactPointer[],
): ArtifactPointer[] {
  const out: ArtifactPointer[] = [];
  if (prior) {
    for (const summary of prior) {
      out.push(...summary.artifactPointers);
    }
  }
  out.push(...fresh);
  // Cap growth: keep the most recent 64 pointers.
  return out.slice(-64);
}

/**
 * Deterministic structured summary from older turns (no LLM required).
 */
export function buildDeterministicSummary(input: {
  goal: string;
  constraints: string[];
  olderTurns: CompactionTurn[];
  retainedTurnStart: number;
  retainedTurnEnd: number;
  taskPlan?: TaskPlanSnapshot;
  priorSummaries?: CompactedSessionSummary[];
  budget: TokenBudgetConfig;
  now: string;
  tokenEstimateBefore: number;
  artifactIdFactory: () => string;
  llmNarrative?: string;
}): CompactedSessionSummary {
  const modifiedFiles = collectModifiedFiles(
    input.olderTurns,
    input.priorSummaries,
  );
  const keyDecisions = collectDecisions(
    input.olderTurns,
    input.priorSummaries,
    input.budget,
  );
  if (input.llmNarrative?.trim()) {
    keyDecisions.push(clip(input.llmNarrative.trim(), input.budget.errorSnippetChars));
  }
  const latestErrors = collectErrors(
    input.olderTurns,
    input.priorSummaries,
    input.budget,
  );
  const testOut = latestTestOutput(
    input.olderTurns,
    input.priorSummaries,
    input.budget,
  );
  const freshPointers = buildArtifactPointers(
    input.olderTurns,
    input.budget,
    input.artifactIdFactory,
  );
  const artifactPointers = mergePriorPointers(
    input.priorSummaries,
    freshPointers,
  );
  const generation =
    (input.priorSummaries?.reduce(
      (max, s) => Math.max(max, s.generation),
      0,
    ) ?? 0) + 1;

  const draft: CompactedSessionSummary = {
    goal: input.goal,
    constraints: [...input.constraints],
    ...(input.taskPlan ? { taskPlan: input.taskPlan } : {}),
    modifiedFiles,
    keyDecisions,
    latestErrors,
    ...(testOut ? { latestTestOutput: testOut } : {}),
    artifactPointers,
    compactedTurnRange: {
      from: input.retainedTurnStart,
      to: input.retainedTurnEnd,
    },
    compactedAt: input.now,
    tokenEstimateBefore: input.tokenEstimateBefore,
    tokenEstimateAfter: 0,
    generation,
  };

  // Bound summary size by truncating decisions/errors/pointers if needed.
  let prompt = summaryToPromptText(draft);
  let tokens = estimateTokensFromText(prompt);
  while (
    tokens > input.budget.maxSummaryTokens &&
    (draft.keyDecisions.length > 2 ||
      draft.latestErrors.length > 1 ||
      draft.artifactPointers.length > 4)
  ) {
    if (draft.artifactPointers.length > 4) {
      draft.artifactPointers = draft.artifactPointers.slice(-4);
    } else if (draft.keyDecisions.length > 2) {
      draft.keyDecisions = draft.keyDecisions.slice(-2);
    } else if (draft.latestErrors.length > 1) {
      draft.latestErrors = draft.latestErrors.slice(-1);
    } else {
      break;
    }
    prompt = summaryToPromptText(draft);
    tokens = estimateTokensFromText(prompt);
  }
  draft.tokenEstimateAfter = tokens;
  return draft;
}

/**
 * Compact a session when estimated tokens exceed the configured threshold
 * (default 70% of context window). Keeps the most recent N turns verbatim.
 */
export async function compactSession(
  state: CompactionSessionState,
  options: CompactOptions = {},
): Promise<CompactionResult> {
  const budget = mergeBudget(options.budget);
  const estimate = estimateSessionTokens(state, budget);
  const force = options.force === true;

  if (!force && !estimate.exceedsThreshold) {
    return {
      compacted: false,
      reason: `Below threshold (${estimate.totalTokens}/${estimate.thresholdTokens} tokens)`,
      summary: null,
      retainedTurns: [...state.turns],
      tokenEstimate: estimate,
      nextState: {
        goal: state.goal,
        ...(state.constraints ? { constraints: [...state.constraints] } : {}),
        ...(state.taskPlan !== undefined ? { taskPlan: state.taskPlan } : {}),
        turns: [...state.turns],
        ...(state.priorSummaries
          ? { priorSummaries: [...state.priorSummaries] }
          : {}),
      },
    };
  }

  if (state.turns.length <= budget.keepRecentTurns) {
    return {
      compacted: false,
      reason: `Not enough turns to compact (have ${state.turns.length}, keep ${budget.keepRecentTurns})`,
      summary: null,
      retainedTurns: [...state.turns],
      tokenEstimate: estimate,
      nextState: {
        goal: state.goal,
        ...(state.constraints ? { constraints: [...state.constraints] } : {}),
        ...(state.taskPlan !== undefined ? { taskPlan: state.taskPlan } : {}),
        turns: [...state.turns],
        ...(state.priorSummaries
          ? { priorSummaries: [...state.priorSummaries] }
          : {}),
      },
    };
  }

  const keep = budget.keepRecentTurns;
  const older = state.turns.slice(0, Math.max(0, state.turns.length - keep));
  const recent = state.turns.slice(Math.max(0, state.turns.length - keep));
  const planSnap = toPlanSnapshot(state.taskPlan);
  const constraints = [...(state.constraints ?? [])];
  if (planSnap) {
    for (const c of planSnap.constraints) {
      if (!constraints.includes(c)) constraints.push(c);
    }
  }

  let artifactSeq = 0;
  const artifactIdFactory =
    options.artifactIdFactory ??
    (() => {
      artifactSeq += 1;
      return `art_${artifactSeq}`;
    });

  let llmNarrative: string | undefined;
  if (options.llmSummarizer && options.offline !== true) {
    const narrative = await options.llmSummarizer({
      goal: state.goal,
      constraints,
      olderTurns: older,
      ...(planSnap ? { taskPlan: planSnap } : {}),
      modifiedFiles: collectModifiedFiles(older, state.priorSummaries),
      latestErrors: collectErrors(older, state.priorSummaries, budget),
    });
    if (narrative.trim()) llmNarrative = narrative.trim();
  }

  const fromTurn = older[0]?.turn ?? 0;
  const toTurn = older[older.length - 1]?.turn ?? fromTurn;

  const summary = buildDeterministicSummary({
    goal: state.goal,
    constraints,
    olderTurns: older,
    retainedTurnStart: fromTurn,
    retainedTurnEnd: toTurn,
    ...(planSnap ? { taskPlan: planSnap } : {}),
    ...(state.priorSummaries ? { priorSummaries: state.priorSummaries } : {}),
    budget,
    now: nowIso(options.now),
    tokenEstimateBefore: estimate.totalTokens,
    artifactIdFactory,
    ...(llmNarrative ? { llmNarrative } : {}),
  });

  const summaryTurn: CompactionTurn = {
    turn: 0,
    role: "system_summary",
    content: summaryToPromptText(summary),
    decisions: summary.keyDecisions.slice(0, 3),
    modifiedFiles: summary.modifiedFiles,
  };

  const retainedTurns = [summaryTurn, ...recent];
  const nextState: CompactionSessionState = {
    goal: state.goal,
    constraints,
    ...(state.taskPlan !== undefined ? { taskPlan: state.taskPlan } : {}),
    turns: retainedTurns,
    priorSummaries: [summary],
  };
  const nextEstimate = estimateSessionTokens(nextState, budget);

  return {
    compacted: true,
    reason: force
      ? "Forced compaction"
      : `Exceeded ${budget.thresholdRatio * 100}% threshold (${estimate.totalTokens}/${estimate.thresholdTokens})`,
    summary,
    retainedTurns,
    tokenEstimate: nextEstimate,
    nextState,
  };
}

/**
 * Synchronous offline helper — never invokes the LLM summarizer.
 */
export function compactSessionSync(
  state: CompactionSessionState,
  options: Omit<CompactOptions, "llmSummarizer"> = {},
): CompactionResult {
  return compactSessionOffline(state, options);
}

function compactSessionOffline(
  state: CompactionSessionState,
  options: Omit<CompactOptions, "llmSummarizer"> = {},
): CompactionResult {
  const budget = mergeBudget(options.budget);
  const estimate = estimateSessionTokens(state, budget);
  const force = options.force === true;

  if (!force && !estimate.exceedsThreshold) {
    return {
      compacted: false,
      reason: `Below threshold (${estimate.totalTokens}/${estimate.thresholdTokens} tokens)`,
      summary: null,
      retainedTurns: [...state.turns],
      tokenEstimate: estimate,
      nextState: cloneState(state),
    };
  }

  if (state.turns.length <= budget.keepRecentTurns) {
    return {
      compacted: false,
      reason: `Not enough turns to compact (have ${state.turns.length}, keep ${budget.keepRecentTurns})`,
      summary: null,
      retainedTurns: [...state.turns],
      tokenEstimate: estimate,
      nextState: cloneState(state),
    };
  }

  const keep = budget.keepRecentTurns;
  const older = state.turns.slice(0, Math.max(0, state.turns.length - keep));
  const recent = state.turns.slice(Math.max(0, state.turns.length - keep));
  const planSnap = toPlanSnapshot(state.taskPlan);
  const constraints = [...(state.constraints ?? [])];
  if (planSnap) {
    for (const c of planSnap.constraints) {
      if (!constraints.includes(c)) constraints.push(c);
    }
  }

  let artifactSeq = 0;
  const artifactIdFactory =
    options.artifactIdFactory ??
    (() => {
      artifactSeq += 1;
      return `art_${artifactSeq}`;
    });

  const fromTurn = older[0]?.turn ?? 0;
  const toTurn = older[older.length - 1]?.turn ?? fromTurn;

  const summary = buildDeterministicSummary({
    goal: state.goal,
    constraints,
    olderTurns: older,
    retainedTurnStart: fromTurn,
    retainedTurnEnd: toTurn,
    ...(planSnap ? { taskPlan: planSnap } : {}),
    ...(state.priorSummaries ? { priorSummaries: state.priorSummaries } : {}),
    budget,
    now: nowIso(options.now),
    tokenEstimateBefore: estimate.totalTokens,
    artifactIdFactory,
  });

  const summaryTurn: CompactionTurn = {
    turn: 0,
    role: "system_summary",
    content: summaryToPromptText(summary),
    decisions: summary.keyDecisions.slice(0, 3),
    modifiedFiles: summary.modifiedFiles,
  };

  const retainedTurns = [summaryTurn, ...recent];
  const nextState: CompactionSessionState = {
    goal: state.goal,
    constraints,
    ...(state.taskPlan !== undefined ? { taskPlan: state.taskPlan } : {}),
    turns: retainedTurns,
    priorSummaries: [summary],
  };

  return {
    compacted: true,
    reason: force
      ? "Forced compaction"
      : `Exceeded ${budget.thresholdRatio * 100}% threshold (${estimate.totalTokens}/${estimate.thresholdTokens})`,
    summary,
    retainedTurns,
    tokenEstimate: estimateSessionTokens(nextState, budget),
    nextState,
  };
}

function cloneState(state: CompactionSessionState): CompactionSessionState {
  return {
    goal: state.goal,
    ...(state.constraints ? { constraints: [...state.constraints] } : {}),
    ...(state.taskPlan !== undefined ? { taskPlan: state.taskPlan } : {}),
    turns: [...state.turns],
    ...(state.priorSummaries
      ? { priorSummaries: [...state.priorSummaries] }
      : {}),
  };
}

/** Hook surface the main loop can call each turn. */
export class ContextCompactionEngine {
  private readonly defaultOptions: CompactOptions;

  constructor(defaultOptions: CompactOptions = {}) {
    this.defaultOptions = defaultOptions;
  }

  estimate(state: CompactionSessionState) {
    return estimateSessionTokens(state, this.defaultOptions.budget);
  }

  needsCompaction(state: CompactionSessionState): boolean {
    return this.estimate(state).exceedsThreshold;
  }

  async compact(
    state: CompactionSessionState,
    options: CompactOptions = {},
  ): Promise<CompactionResult> {
    return compactSession(state, { ...this.defaultOptions, ...options });
  }

  compactOffline(
    state: CompactionSessionState,
    options: Omit<CompactOptions, "llmSummarizer"> = {},
  ): CompactionResult {
    return compactSessionSync(state, {
      ...this.defaultOptions,
      ...options,
      offline: true,
    });
  }
}
