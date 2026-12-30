/**
 * Live AgentToolLoop hooks for AG-10 context + V2 planning/compaction wiring.
 *
 * All features are opt-in; defaults leave existing loop behavior unchanged.
 */

import {
  ContextCompactionEngine,
  summaryToPromptText,
} from "../compaction/index.js";
import type {
  CompactOptions,
  CompactionSessionState,
  CompactionTurn,
  TokenBudgetConfig,
} from "../compaction/index.js";
import {
  PlanExecuteReplanMachine,
  createPlanningTools,
} from "../planning/index.js";
import type {
  PlanEvent,
  ReplanPolicy,
  TaskPlan,
} from "../planning/index.js";
import type {
  AgentLoopMessage,
  AgentToolDefinition,
  AgentToolLoopEvent,
  AgentToolLoopOptions,
} from "../types.js";
import {
  buildRepoMap,
  repoMapToPromptBlock,
  type RepoMapOptions,
  type RepoMapResult,
} from "./repo-map.js";
import {
  createCodeGraphContextTools,
  type CodeGraphContextToolOptions,
} from "./code-graph-tools.js";

export interface PlanningHookConfig {
  enabled: boolean;
  policy?: Partial<ReplanPolicy>;
}

export interface CompactionHookConfig {
  enabled: boolean;
  budget?: Partial<TokenBudgetConfig>;
  offline?: boolean;
  llmSummarizer?: CompactOptions["llmSummarizer"];
}

export interface RepoMapHookConfig {
  enabled: boolean;
  maxTokens?: number;
  focusPaths?: readonly string[];
  injectOnFirstTurn?: boolean;
}

export interface CodeGraphToolsHookConfig {
  enabled: boolean;
  toolOptions?: CodeGraphContextToolOptions;
}

export interface ResolvedLoopHooks {
  planning: PlanningHookConfig;
  compaction: CompactionHookConfig;
  repoMap: RepoMapHookConfig;
  codeGraphTools: CodeGraphToolsHookConfig;
}

function asEnabledFlag(
  value: boolean | { enabled?: boolean } | undefined,
  defaultEnabled = false,
): boolean {
  if (value === undefined) return defaultEnabled;
  if (typeof value === "boolean") return value;
  return value.enabled !== false;
}

/** Normalize opt-in hook options from AgentToolLoopOptions. */
export function resolveLoopHooks(
  options: Pick<
    AgentToolLoopOptions,
    "planning" | "compaction" | "repoMap" | "codeGraphTools"
  >,
): ResolvedLoopHooks {
  const planningRaw = options.planning;
  const compactionRaw = options.compaction;
  const repoMapRaw = options.repoMap;
  const codeGraphRaw = options.codeGraphTools;

  return {
    planning: {
      enabled: asEnabledFlag(planningRaw, false),
      ...(typeof planningRaw === "object" && planningRaw.policy
        ? { policy: planningRaw.policy }
        : {}),
    },
    compaction: {
      enabled: asEnabledFlag(compactionRaw, false),
      ...(typeof compactionRaw === "object"
        ? {
            ...(compactionRaw.budget ? { budget: compactionRaw.budget } : {}),
            ...(compactionRaw.offline !== undefined
              ? { offline: compactionRaw.offline }
              : {}),
            ...(compactionRaw.llmSummarizer
              ? { llmSummarizer: compactionRaw.llmSummarizer }
              : {}),
          }
        : {}),
    },
    repoMap: {
      enabled: asEnabledFlag(repoMapRaw, false),
      ...(typeof repoMapRaw === "object"
        ? {
            ...(repoMapRaw.maxTokens !== undefined
              ? { maxTokens: repoMapRaw.maxTokens }
              : {}),
            ...(repoMapRaw.focusPaths
              ? { focusPaths: repoMapRaw.focusPaths }
              : {}),
            injectOnFirstTurn: repoMapRaw.injectOnFirstTurn !== false,
          }
        : { injectOnFirstTurn: true }),
    },
    codeGraphTools: {
      enabled: asEnabledFlag(codeGraphRaw, false),
      ...(typeof codeGraphRaw === "object" && codeGraphRaw.toolOptions
        ? { toolOptions: codeGraphRaw.toolOptions }
        : {}),
    },
  };
}

export function planEventToLoopEvent(event: PlanEvent): AgentToolLoopEvent {
  return {
    kind: "plan_updated",
    planEvent: event,
    timestamp:
      "timestamp" in event && typeof event.timestamp === "string"
        ? event.timestamp
        : new Date().toISOString(),
  };
}

export function createPlanningHook(input: {
  config: PlanningHookConfig;
  emit: (event: AgentToolLoopEvent) => void;
}): {
  machine: PlanExecuteReplanMachine;
  tools: AgentToolDefinition[];
} {
  const machine = new PlanExecuteReplanMachine({
    ...(input.config.policy ? { policy: input.config.policy } : {}),
    onEvent: (event) => {
      input.emit(planEventToLoopEvent(event));
    },
  });
  return {
    machine,
    tools: createPlanningTools(machine),
  };
}

export function buildInjectedRepoMap(input: {
  workspaceRoot: string;
  config: RepoMapHookConfig;
  allowedReadPaths?: readonly string[];
}): RepoMapResult {
  const focusPaths =
    input.config.focusPaths ??
    (input.allowedReadPaths && input.allowedReadPaths.length > 0
      ? input.allowedReadPaths
      : undefined);
  const options: RepoMapOptions = {
    workspaceRoot: input.workspaceRoot,
    ...(input.config.maxTokens !== undefined
      ? { maxTokens: input.config.maxTokens }
      : {}),
    ...(focusPaths ? { focusPaths } : {}),
  };
  return buildRepoMap(options);
}

export function appendRepoMapToSystemPrompt(
  systemPrompt: string,
  repoMap: RepoMapResult,
): string {
  return `${systemPrompt}\n\n${repoMapToPromptBlock(repoMap)}`;
}

export function createCompactionHook(config: CompactionHookConfig): {
  engine: ContextCompactionEngine;
  initialState: (goal: string) => CompactionSessionState;
} {
  const engine = new ContextCompactionEngine({
    ...(config.budget ? { budget: config.budget } : {}),
    ...(config.offline !== undefined ? { offline: config.offline } : {}),
    ...(config.llmSummarizer ? { llmSummarizer: config.llmSummarizer } : {}),
  });
  return {
    engine,
    initialState: (goal: string): CompactionSessionState => ({
      goal,
      constraints: [],
      turns: [],
      priorSummaries: [],
    }),
  };
}

/** Append one completed loop turn into the compaction session state. */
export function appendTurnToCompactionState(
  state: CompactionSessionState,
  input: {
    turn: number;
    assistantOutput: string;
    toolResults: Array<{
      toolName: string;
      content: string;
      isError?: boolean;
      modifiedFiles?: string[];
    }>;
    modifiedFiles?: string[];
    taskPlan?: TaskPlan | null;
  },
): CompactionSessionState {
  const turns: CompactionTurn[] = [...state.turns];
  if (input.assistantOutput.trim()) {
    turns.push({
      turn: input.turn,
      role: "assistant",
      content: input.assistantOutput,
      ...(input.modifiedFiles && input.modifiedFiles.length > 0
        ? { modifiedFiles: [...input.modifiedFiles] }
        : {}),
    });
  }
  for (const tool of input.toolResults) {
    turns.push({
      turn: input.turn,
      role: "tool",
      toolName: tool.toolName,
      content: tool.content,
      ...(tool.isError ? { isError: true } : {}),
      ...(tool.modifiedFiles && tool.modifiedFiles.length > 0
        ? { modifiedFiles: [...tool.modifiedFiles] }
        : {}),
    });
  }
  return {
    goal: state.goal,
    ...(state.constraints ? { constraints: [...state.constraints] } : {}),
    ...(input.taskPlan !== undefined
      ? { taskPlan: input.taskPlan }
      : state.taskPlan !== undefined
        ? { taskPlan: state.taskPlan }
        : {}),
    turns,
    ...(state.priorSummaries
      ? { priorSummaries: [...state.priorSummaries] }
      : {}),
  };
}

/**
 * Rebuild model messages after compaction while preserving the original goal
 * and injecting the structured summary.
 */
export function applyCompactionToMessages(input: {
  systemPrompt: string;
  userPrompt: string;
  previousMessages: AgentLoopMessage[];
  nextState: CompactionSessionState;
}): AgentLoopMessage[] {
  const messages: AgentLoopMessage[] = [
    { role: "system", content: input.systemPrompt },
    { role: "user", content: input.userPrompt },
  ];

  for (const turn of input.nextState.turns) {
    if (turn.role === "system_summary") {
      messages.push({
        role: "user",
        content: turn.content,
      });
      continue;
    }
    if (turn.role === "assistant" || turn.role === "assistant_tools") {
      messages.push({
        role: "assistant",
        content: turn.content,
      });
      continue;
    }
    if (turn.role === "tool") {
      messages.push({
        role: "user",
        content: `[tool:${turn.toolName ?? "unknown"}] ${turn.content}`,
      });
      continue;
    }
    if (turn.role === "user") {
      // Avoid duplicating the original goal user message.
      if (turn.content === input.userPrompt) continue;
      messages.push({ role: "user", content: turn.content });
    }
  }

  // If compaction produced a summary but no turns mapped, still inject summary text.
  if (
    input.nextState.priorSummaries &&
    input.nextState.priorSummaries.length > 0 &&
    !input.nextState.turns.some((t) => t.role === "system_summary")
  ) {
    const latest =
      input.nextState.priorSummaries[input.nextState.priorSummaries.length - 1]!;
    messages.splice(2, 0, {
      role: "user",
      content: summaryToPromptText(latest),
    });
  }

  return messages;
}

export function createCodeGraphHookTools(
  config: CodeGraphToolsHookConfig,
): AgentToolDefinition[] {
  if (!config.enabled) return [];
  return createCodeGraphContextTools(config.toolOptions ?? {});
}
