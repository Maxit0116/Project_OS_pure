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

  constructor(onEvent?: (event: AgentToolLoopEvent) => void) {
    this.onEvent = onEvent;
  }

  emit(event: AgentToolLoopEvent): void {
    this.events.push(event);
    this.onEvent?.(event);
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
  }): void {
    this.inputTokens = Math.max(0, usage.inputTokens);
    this.outputTokens = Math.max(0, usage.outputTokens);
    if (usage.toolCalls !== undefined) {
      this.toolCalls = Math.max(0, usage.toolCalls);
    }
  }

  recordTurn(turn: AgentToolLoopTurnRecord): void {
    this.turns.push(turn);
    this.toolCalls += turn.toolCalls.length;
    for (const diff of turn.fileDiffs) this.fileDiffs.push(diff);
    for (const verification of turn.verifications) {
      this.verifications.push(verification);
    }
  }

  totalTokens(): number {
    return this.inputTokens + this.outputTokens;
  }

  toolCallCount(): number {
    return this.toolCalls;
  }

  usageSnapshot(): {
    inputTokens: number;
    outputTokens: number;
    toolCalls: number;
  } {
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      toolCalls: this.toolCalls,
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
    messages?: AgentToolLoopResult["messages"];
    toolProfile?: AgentToolLoopResult["toolProfile"];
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
      ...(input.messages ? { messages: input.messages } : {}),
      ...(input.toolProfile ? { toolProfile: input.toolProfile } : {}),
    };
  }
}

export function summarizeToolResultForModel(result: AgentToolCallResult): string {
  if (result.isError || !result.ok) {
    return JSON.stringify({
      ok: false,
      error: result.content,
      ...(result.data ? { data: result.data } : {}),
    });
  }
  return result.content;
}
