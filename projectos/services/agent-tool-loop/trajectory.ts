import {
  redactLivePathText,
  redactLivePathValue,
} from "../harness/security/live-path.js";
import {
  computeEffectiveTokens,
  type TokenUsageForBudget,
} from "./effective-token-budget.js";
import type {
  AgentFileDiffRecord,
  AgentModelTurnUsage,
  AgentToolCallResult,
  AgentToolLoopEvent,
  AgentToolLoopResult,
  AgentToolLoopTieringMetrics,
  AgentToolLoopTurnRecord,
  AgentVerificationRecord,
} from "./types.js";
import type { AgentToolLoopVerifierMetrics } from "./verifier/types.js";

export class TrajectoryRecorder {
  readonly events: AgentToolLoopEvent[] = [];
  readonly turns: AgentToolLoopTurnRecord[] = [];
  readonly fileDiffs: AgentFileDiffRecord[] = [];
  readonly verifications: AgentVerificationRecord[] = [];
  private inputTokens = 0;
  private outputTokens = 0;
  private cacheReadInputTokens = 0;
  private cacheCreationInputTokens = 0;
  private toolCalls = 0;
  private readonly onEvent: ((event: AgentToolLoopEvent) => void) | undefined;
  private readonly workspaceRoot: string | undefined;

  constructor(
    onEvent?: (event: AgentToolLoopEvent) => void,
    options?: { workspaceRoot?: string },
  ) {
    this.onEvent = onEvent;
    this.workspaceRoot = options?.workspaceRoot;
  }

  emit(event: AgentToolLoopEvent): void {
    // X13-B: scrub secrets from trajectory events before retention / callbacks.
    const redacted = redactLivePathValue(event, this.workspaceRoot);
    this.events.push(redacted);
    this.onEvent?.(redacted);
  }

  addUsage(usage?: AgentModelTurnUsage): void {
    if (!usage) return;
    this.inputTokens += usage.inputTokens;
    this.outputTokens += usage.outputTokens;
    this.cacheReadInputTokens += usage.cacheReadInputTokens ?? 0;
    this.cacheCreationInputTokens += usage.cacheCreationInputTokens ?? 0;
  }

  /**
   * Seed cumulative usage after resume-from-checkpoint so budgets and
   * subsequent checkpoints stay consistent with prior turns.
   */
  seedUsage(usage: {
    inputTokens: number;
    outputTokens: number;
    toolCalls?: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
  }): void {
    this.inputTokens = Math.max(0, usage.inputTokens);
    this.outputTokens = Math.max(0, usage.outputTokens);
    if (usage.toolCalls !== undefined) {
      this.toolCalls = Math.max(0, usage.toolCalls);
    }
    if (usage.cacheReadInputTokens !== undefined) {
      this.cacheReadInputTokens = Math.max(0, usage.cacheReadInputTokens);
    }
    if (usage.cacheCreationInputTokens !== undefined) {
      this.cacheCreationInputTokens = Math.max(
        0,
        usage.cacheCreationInputTokens,
      );
    }
  }

  recordTurn(turn: AgentToolLoopTurnRecord): void {
    const redacted = redactLivePathValue(turn, this.workspaceRoot);
    this.turns.push(redacted);
    this.toolCalls += redacted.toolCalls.length;
    for (const diff of redacted.fileDiffs) this.fileDiffs.push(diff);
    for (const verification of redacted.verifications) {
      this.verifications.push(verification);
    }
  }

  /** Raw cumulative input+output (legacy accounting). */
  totalTokens(): number {
    return this.inputTokens + this.outputTokens;
  }

  /**
   * V15-1 KV-cache-aware effective tokens for run-budget checks.
   * Cache hits count at 10%; falls back to {@link totalTokens} without cache
   * telemetry.
   */
  effectiveTokens(): number {
    return computeEffectiveTokens(this.usageForBudget());
  }

  usageForBudget(): TokenUsageForBudget {
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      ...(this.cacheReadInputTokens > 0
        ? { cacheReadInputTokens: this.cacheReadInputTokens }
        : {}),
    };
  }

  toolCallCount(): number {
    return this.toolCalls;
  }

  usageSnapshot(): {
    inputTokens: number;
    outputTokens: number;
    toolCalls: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
  } {
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      toolCalls: this.toolCalls,
      ...(this.cacheReadInputTokens > 0
        ? { cacheReadInputTokens: this.cacheReadInputTokens }
        : {}),
      ...(this.cacheCreationInputTokens > 0
        ? { cacheCreationInputTokens: this.cacheCreationInputTokens }
        : {}),
    };
  }

  buildResult(input: {
    runId: string;
    projectId: string;
    workspaceRoot: string;
    status: AgentToolLoopResult["status"];
    finalOutput: string;
    startedAt: string;
    completedAt: string;
    stopReason: string;
    error?: string;
    durability?: AgentToolLoopResult["durability"];
    estimatedCostUsd?: number;
    tiering?: AgentToolLoopTieringMetrics;
    verifierMetrics?: AgentToolLoopVerifierMetrics;
    messages?: AgentToolLoopResult["messages"];
    toolProfile?: AgentToolLoopResult["toolProfile"];
    subagentUsage?: AgentToolLoopResult["subagentUsage"];
    zeroDiffNudgesTriggered?: number;
    deadEndBreakerTriggers?: number;
    deadEndRollbacks?: number;
    rollbackBackend?: AgentToolLoopResult["rollbackBackend"];
    /** V28 Track B: clean-context diagnosis injected after dead-end rollback. */
    rollbackDiagnosisUsed?: boolean;
    behavioralNudges?: number;
    specVerifier?: AgentToolLoopResult["specVerifier"];
    compactedToolOutputs?: number;
    compactedCharsSaved?: number;
    bestCheckpointRestores?: number;
    zeroEditGuardTriggers?: number;
    preFinishGateTriggers?: number;
    /** X9-A: requirement coverage gap-check nudges. */
    requirementCoverageNudges?: number;
    /** X9-A: assertion-diff Hypothesis Pivot injections. */
    hypothesisPivots?: number;
    /** X10-A: post-green stop-guard warnings. */
    postGreenStopWarnings?: number;
    /** X10-A: post-green last-green restores. */
    postGreenRestores?: number;
    /** X10-A: parallel read-only batches. */
    parallelReadBatches?: number;
    /** X10-A: parallel read-only calls. */
    parallelReadCalls?: number;
    /** X11-A: task domain for prompt pruning. */
    promptDomain?: AgentToolLoopResult["promptDomain"];
    /** X11-A: chars saved by domain prompt pruning. */
    prunedPromptCharsSaved?: number;
    /** X11-A: import/symbol diagnostic signature hints. */
    importSymbolDiagnosticHints?: number;
    x2Adoption?: AgentToolLoopResult["x2Adoption"];
    adaptiveComped?: number;
    adaptiveCharsSaved?: number;
    cachePrefixStable?: boolean;
    runtimeVerifyTriggers?: number;
    symbolGraphPivots?: number;
    oscillationBlocks?: number;
    tunnelVisionNudges?: number;
    cleanContextCriticTriggers?: number;
  }): AgentToolLoopResult {
    const started = Date.parse(input.startedAt);
    const completed = Date.parse(input.completedAt);
    return {
      runId: input.runId,
      projectId: input.projectId,
      workspaceRoot: input.workspaceRoot,
      status: input.status,
      finalOutput: input.finalOutput,
      turns: this.turns,
      events: this.events,
      fileDiffs: this.fileDiffs,
      verifications: this.verifications,
      usage: {
        inputTokens: this.inputTokens,
        outputTokens: this.outputTokens,
        toolCalls: this.toolCalls,
        ...(this.cacheReadInputTokens > 0
          ? { cacheReadInputTokens: this.cacheReadInputTokens }
          : {}),
        ...(this.cacheCreationInputTokens > 0
          ? { cacheCreationInputTokens: this.cacheCreationInputTokens }
          : {}),
        ...(input.estimatedCostUsd !== undefined
          ? { estimatedCostUsd: input.estimatedCostUsd }
          : {}),
      },
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      durationMs: Number.isFinite(started) && Number.isFinite(completed)
        ? Math.max(0, completed - started)
        : 0,
      stopReason: input.stopReason,
      ...(input.error ? { error: input.error } : {}),
      ...(input.durability ? { durability: input.durability } : {}),
      ...(input.tiering ? { tiering: input.tiering } : {}),
      ...(input.verifierMetrics
        ? { verifierMetrics: input.verifierMetrics }
        : {}),
      ...(input.messages ? { messages: input.messages } : {}),
      ...(input.toolProfile ? { toolProfile: input.toolProfile } : {}),
      ...(input.subagentUsage ? { subagentUsage: input.subagentUsage } : {}),
      ...(input.zeroDiffNudgesTriggered !== undefined
        ? { zeroDiffNudgesTriggered: input.zeroDiffNudgesTriggered }
        : {}),
      ...(input.deadEndBreakerTriggers !== undefined
        ? { deadEndBreakerTriggers: input.deadEndBreakerTriggers }
        : {}),
      ...(input.deadEndRollbacks !== undefined
        ? { deadEndRollbacks: input.deadEndRollbacks }
        : {}),
      ...(input.rollbackBackend !== undefined
        ? { rollbackBackend: input.rollbackBackend }
        : {}),
      ...(input.rollbackDiagnosisUsed
        ? { rollbackDiagnosisUsed: true }
        : {}),
      ...(input.behavioralNudges !== undefined
        ? { behavioralNudges: input.behavioralNudges }
        : {}),
      ...(input.specVerifier ? { specVerifier: input.specVerifier } : {}),
      ...(input.compactedToolOutputs !== undefined
        ? { compactedToolOutputs: input.compactedToolOutputs }
        : {}),
      ...(input.compactedCharsSaved !== undefined
        ? { compactedCharsSaved: input.compactedCharsSaved }
        : {}),
      ...(input.bestCheckpointRestores !== undefined
        ? { bestCheckpointRestores: input.bestCheckpointRestores }
        : {}),
      ...(input.zeroEditGuardTriggers !== undefined
        ? { zeroEditGuardTriggers: input.zeroEditGuardTriggers }
        : {}),
      ...(input.preFinishGateTriggers !== undefined
        ? { preFinishGateTriggers: input.preFinishGateTriggers }
        : {}),
      ...(input.requirementCoverageNudges !== undefined
        ? { requirementCoverageNudges: input.requirementCoverageNudges }
        : {}),
      ...(input.hypothesisPivots !== undefined
        ? { hypothesisPivots: input.hypothesisPivots }
        : {}),
      ...(input.postGreenStopWarnings !== undefined
        ? { postGreenStopWarnings: input.postGreenStopWarnings }
        : {}),
      ...(input.postGreenRestores !== undefined
        ? { postGreenRestores: input.postGreenRestores }
        : {}),
      ...(input.parallelReadBatches !== undefined
        ? { parallelReadBatches: input.parallelReadBatches }
        : {}),
      ...(input.parallelReadCalls !== undefined
        ? { parallelReadCalls: input.parallelReadCalls }
        : {}),
      ...(input.promptDomain !== undefined
        ? { promptDomain: input.promptDomain }
        : {}),
      ...(input.prunedPromptCharsSaved !== undefined
        ? { prunedPromptCharsSaved: input.prunedPromptCharsSaved }
        : {}),
      ...(input.importSymbolDiagnosticHints !== undefined
        ? {
            importSymbolDiagnosticHints: input.importSymbolDiagnosticHints,
          }
        : {}),
      ...(input.x2Adoption ? { x2Adoption: input.x2Adoption } : {}),
      ...(input.adaptiveComped !== undefined
        ? { adaptiveComped: input.adaptiveComped }
        : {}),
      ...(input.adaptiveCharsSaved !== undefined
        ? { adaptiveCharsSaved: input.adaptiveCharsSaved }
        : {}),
      ...(input.cachePrefixStable !== undefined
        ? { cachePrefixStable: input.cachePrefixStable }
        : {}),
      ...(input.runtimeVerifyTriggers !== undefined
        ? { runtimeVerifyTriggers: input.runtimeVerifyTriggers }
        : {}),
      ...(input.symbolGraphPivots !== undefined
        ? { symbolGraphPivots: input.symbolGraphPivots }
        : {}),
      ...(input.oscillationBlocks !== undefined
        ? { oscillationBlocks: input.oscillationBlocks }
        : {}),
      ...(input.tunnelVisionNudges !== undefined
        ? { tunnelVisionNudges: input.tunnelVisionNudges }
        : {}),
      ...(input.cleanContextCriticTriggers !== undefined
        ? { cleanContextCriticTriggers: input.cleanContextCriticTriggers }
        : {}),
    };
  }
}

/** Soft cap for a single bash tool result before head+tail truncation (V11-1). */
export const BASH_RESULT_SOFT_LIMIT_CHARS = 10_000;
export const BASH_RESULT_HEAD_CHARS = 4_000;
export const BASH_RESULT_TAIL_CHARS = 4_000;

const BASH_TRUNCATION_HINT =
  "prefer grep or read_file with line ranges";

/**
 * Cap oversized bash stdout/stderr returns: head 4k + tail 4k with a concise
 * omitted-char hint so a single `cat`/`find` dump cannot blow the context.
 */
export function truncateOversizedBashContent(
  content: string,
  options?: {
    softLimit?: number;
    headChars?: number;
    tailChars?: number;
  },
): string {
  const softLimit = options?.softLimit ?? BASH_RESULT_SOFT_LIMIT_CHARS;
  const headChars = options?.headChars ?? BASH_RESULT_HEAD_CHARS;
  const tailChars = options?.tailChars ?? BASH_RESULT_TAIL_CHARS;
  if (content.length <= softLimit) return content;
  const omitted = Math.max(0, content.length - headChars - tailChars);
  return (
    `${content.slice(0, headChars)}` +
    `\n... [truncated ${omitted} chars; ${BASH_TRUNCATION_HINT}] ...\n` +
    `${content.slice(-tailChars)}`
  );
}

export function summarizeToolResultForModel(
  result: AgentToolCallResult,
  options?: { workspaceRoot?: string },
): string {
  let content: string;
  if (result.isError || !result.ok) {
    content = JSON.stringify({
      ok: false,
      error: result.content,
      ...(result.data ? { data: result.data } : {}),
    });
  } else {
    content = result.content;
  }
  // X13-B: stronger secret scrub before the model sees tool output.
  content = redactLivePathText(content, options?.workspaceRoot);
  if (result.toolName === "bash") {
    return truncateOversizedBashContent(content);
  }
  return content;
}
