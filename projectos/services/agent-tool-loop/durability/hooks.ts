/**
 * Live AgentToolLoop durability hooks (V4-1).
 *
 * All features are opt-in; defaults leave existing loop behavior unchanged.
 */

import { CheckpointStore } from "../checkpoint/store.js";
import {
  loadResumeState,
  shouldSkipSideEffect,
} from "../checkpoint/resume.js";
import type {
  CheckpointGitAnchor,
  CheckpointStepRecord,
  CheckpointTokenUsage,
} from "../checkpoint/types.js";
import type {
  AgentLoopMessage,
  AgentToolCallRequest,
  AgentToolCallResult,
  AgentToolLoopOptions,
} from "../types.js";
import type { TaskPlan } from "../planning/types.js";
import type { CompactedSessionSummary } from "../compaction/types.js";
import { createCommandSandbox, type CommandSandbox } from "./command-sandbox.js";
import {
  createGitSnapshotGuard,
  type GitSnapshotGuard,
} from "./git-snapshot-guard.js";
import {
  createStuckLoopDetector,
  type StuckLoopDetector,
} from "./stuck-loop-detector.js";
import type {
  AgentToolLoopCheckpointOptions,
  AgentToolLoopCommandSandboxOptions,
  AgentToolLoopGitSnapshotOptions,
  AgentToolLoopStuckLoopOptions,
  AgentToolLoopSubprocessWatchdogOptions,
  ResolvedDurabilityHooks,
} from "./types.js";

const DEFAULT_IDLE_MS = 30_000;
const DEFAULT_GRACE_MS = 1_000;

function asEnabledFlag(
  value: boolean | { enabled?: boolean } | undefined,
  defaultEnabled = false,
): boolean {
  if (value === undefined) return defaultEnabled;
  if (typeof value === "boolean") return value;
  return value.enabled !== false;
}

export function resolveDurabilityHooks(
  options: Pick<
    AgentToolLoopOptions,
    | "checkpoint"
    | "stuckLoop"
    | "subprocessWatchdog"
    | "commandSandbox"
    | "gitSnapshot"
  >,
): ResolvedDurabilityHooks {
  const checkpointRaw = options.checkpoint;
  const stuckRaw = options.stuckLoop;
  const watchdogRaw = options.subprocessWatchdog;
  const sandboxRaw = options.commandSandbox;
  const snapshotRaw = options.gitSnapshot;

  const checkpointEnabled = asEnabledFlag(checkpointRaw, false);
  const stuckEnabled = asEnabledFlag(stuckRaw, false);
  const watchdogEnabled = asEnabledFlag(watchdogRaw, false);
  const sandboxEnabled = asEnabledFlag(sandboxRaw, false);
  const snapshotEnabled = asEnabledFlag(snapshotRaw, false);

  const checkpointObj =
    typeof checkpointRaw === "object" && checkpointRaw
      ? (checkpointRaw as AgentToolLoopCheckpointOptions)
      : undefined;
  const stuckObj =
    typeof stuckRaw === "object" && stuckRaw
      ? (stuckRaw as AgentToolLoopStuckLoopOptions)
      : undefined;
  const watchdogObj =
    typeof watchdogRaw === "object" && watchdogRaw
      ? (watchdogRaw as AgentToolLoopSubprocessWatchdogOptions)
      : undefined;
  const sandboxObj =
    typeof sandboxRaw === "object" && sandboxRaw
      ? (sandboxRaw as AgentToolLoopCommandSandboxOptions)
      : undefined;
  const snapshotObj =
    typeof snapshotRaw === "object" && snapshotRaw
      ? (snapshotRaw as AgentToolLoopGitSnapshotOptions)
      : undefined;

  return {
    checkpoint: {
      enabled: checkpointEnabled,
      resume: checkpointObj?.resume === true,
      ...(checkpointObj?.stateDirectory
        ? { stateDirectory: checkpointObj.stateDirectory }
        : {}),
      ...(checkpointObj?.store ? { store: checkpointObj.store } : {}),
      ...(checkpointObj?.rollbackToStep !== undefined
        ? { rollbackToStep: checkpointObj.rollbackToStep }
        : {}),
    },
    stuckLoop: {
      enabled: stuckEnabled,
      ...(stuckObj?.consecutiveFailureThreshold !== undefined
        ? {
            consecutiveFailureThreshold:
              stuckObj.consecutiveFailureThreshold,
          }
        : {}),
      ...(stuckObj?.escalationBudget !== undefined
        ? { escalationBudget: stuckObj.escalationBudget }
        : {}),
      ...(stuckObj?.oscillationMinSteps !== undefined
        ? { oscillationMinSteps: stuckObj.oscillationMinSteps }
        : {}),
      ...(stuckObj?.historyLimit !== undefined
        ? { historyLimit: stuckObj.historyLimit }
        : {}),
      ...(stuckObj?.now ? { now: stuckObj.now } : {}),
    },
    subprocessWatchdog: {
      enabled: watchdogEnabled,
      ...(watchdogObj?.wallClockTimeoutMs !== undefined
        ? { wallClockTimeoutMs: watchdogObj.wallClockTimeoutMs }
        : {}),
      idleTimeoutMs: watchdogObj?.idleTimeoutMs ?? DEFAULT_IDLE_MS,
      gracePeriodMs: watchdogObj?.gracePeriodMs ?? DEFAULT_GRACE_MS,
    },
    commandSandbox: {
      enabled: sandboxEnabled,
      strictness: sandboxObj?.strictness ?? "soft",
      approved: sandboxObj?.approved === true,
    },
    gitSnapshot: {
      enabled: snapshotEnabled,
      captureOnStart: snapshotObj?.captureOnStart !== false,
      rollbackOnFailure: snapshotObj?.rollbackOnFailure === true,
      ...(snapshotObj?.snapshotId
        ? { snapshotId: snapshotObj.snapshotId }
        : {}),
      ...(snapshotObj?.message ? { message: snapshotObj.message } : {}),
    },
  };
}

export interface DurabilityRuntime {
  hooks: ResolvedDurabilityHooks;
  checkpointStore: CheckpointStore | null;
  stuckLoop: StuckLoopDetector | null;
  commandSandbox: CommandSandbox | null;
  gitSnapshotGuard: GitSnapshotGuard | null;
  completedSideEffectIds: Set<string>;
  nextStep: number;
  resumedFromStep?: number;
}

export function createDurabilityRuntime(input: {
  options: AgentToolLoopOptions;
  hooks: ResolvedDurabilityHooks;
}): DurabilityRuntime {
  const { options, hooks } = input;
  let checkpointStore: CheckpointStore | null = null;
  if (hooks.checkpoint.enabled) {
    checkpointStore =
      hooks.checkpoint.store ??
      new CheckpointStore({
        runId: options.runId,
        workspaceRoot: options.workspaceRoot,
        ...(options.projectId ? { projectId: options.projectId } : {}),
        ...(hooks.checkpoint.stateDirectory
          ? { stateDirectory: hooks.checkpoint.stateDirectory }
          : {}),
      });
  }

  const stuckLoop = hooks.stuckLoop.enabled
    ? createStuckLoopDetector(hooks.stuckLoop)
    : null;

  const runApprovalsResolved =
    options.sandboxApprovalResolved === true ||
    options.policyAskResolved === true;
  const commandSandbox = hooks.commandSandbox.enabled
    ? createCommandSandbox({
        workspaceRoot: options.workspaceRoot,
        strictness: hooks.commandSandbox.strictness,
        approved: hooks.commandSandbox.approved,
        runApprovalsResolved,
      })
    : null;

  const gitSnapshotGuard = hooks.gitSnapshot.enabled
    ? createGitSnapshotGuard({
        workspaceRoot: options.workspaceRoot,
        ...(hooks.gitSnapshot.snapshotId
          ? { snapshotId: hooks.gitSnapshot.snapshotId }
          : {}),
        ...(hooks.gitSnapshot.message
          ? { message: hooks.gitSnapshot.message }
          : {}),
      })
    : null;

  return {
    hooks,
    checkpointStore,
    stuckLoop,
    commandSandbox,
    gitSnapshotGuard,
    completedSideEffectIds: new Set(),
    nextStep: 1,
  };
}

export interface ResumeHydration {
  messages: AgentLoopMessage[];
  tokenUsage: CheckpointTokenUsage;
  taskPlan: TaskPlan | null;
  compactionSummary: CompactedSessionSummary | null;
  gitAnchor?: CheckpointGitAnchor;
  resumeAfterStep: number;
  nextStep: number;
  completedSideEffectIds: Set<string>;
}

/**
 * Load durable checkpoint state for resume. Returns null when no checkpoint
 * exists yet (fresh run with resume requested).
 */
export function tryHydrateFromCheckpoint(
  runtime: DurabilityRuntime,
  options: AgentToolLoopOptions,
): ResumeHydration | null {
  if (
    !runtime.hooks.checkpoint.enabled ||
    !runtime.hooks.checkpoint.resume ||
    !runtime.checkpointStore
  ) {
    return null;
  }

  try {
    const prepared = loadResumeState(options.runId, {
      store: runtime.checkpointStore,
      workspaceRoot: options.workspaceRoot,
      projectId: options.projectId,
      ...(runtime.hooks.checkpoint.rollbackToStep !== undefined
        ? { rollbackToStep: runtime.hooks.checkpoint.rollbackToStep }
        : {}),
    });
    const ids = new Set(prepared.completedSideEffectIds);
    runtime.completedSideEffectIds = ids;
    runtime.nextStep = prepared.nextStep;
    runtime.resumedFromStep = prepared.resumeAfterStep;
    return {
      messages: prepared.step.messages,
      tokenUsage: prepared.step.tokenUsage,
      taskPlan: prepared.step.taskPlan ?? null,
      compactionSummary: prepared.step.compactionSummary ?? null,
      ...(prepared.step.gitAnchor
        ? { gitAnchor: prepared.step.gitAnchor }
        : {}),
      resumeAfterStep: prepared.resumeAfterStep,
      nextStep: prepared.nextStep,
      completedSideEffectIds: ids,
    };
  } catch {
    // No verified checkpoint yet — start fresh.
    return null;
  }
}

export function sideEffectIdForToolCall(call: AgentToolCallRequest): string {
  return `side_${call.id}`;
}

export function isMutatingToolName(
  name: string,
  readOnly: boolean | undefined,
): boolean {
  if (readOnly === true) return false;
  if (readOnly === false) return true;
  const lower = name.toLowerCase();
  return (
    lower.includes("edit") ||
    lower.includes("patch") ||
    lower.includes("write") ||
    lower === "run_shell" ||
    lower === "bash" ||
    lower.startsWith("mcp:")
  );
}

export function filterToolCallsForResume(
  toolCalls: readonly AgentToolCallRequest[],
  completedSideEffectIds: ReadonlySet<string>,
  isReadOnly: (name: string) => boolean,
): {
  toExecute: AgentToolCallRequest[];
  skipped: AgentToolCallRequest[];
} {
  const toExecute: AgentToolCallRequest[] = [];
  const skipped: AgentToolCallRequest[] = [];
  for (const call of toolCalls) {
    const mutating = isMutatingToolName(call.name, isReadOnly(call.name));
    if (
      mutating &&
      shouldSkipSideEffect(
        completedSideEffectIds,
        sideEffectIdForToolCall(call),
      )
    ) {
      skipped.push(call);
      continue;
    }
    toExecute.push(call);
  }
  return { toExecute, skipped };
}

export function appendCheckpointStep(input: {
  store: CheckpointStore;
  step: number;
  messages: AgentLoopMessage[];
  toolCalls?: AgentToolCallRequest[];
  toolResults?: AgentToolCallResult[];
  tokenUsage: CheckpointTokenUsage;
  taskPlan?: TaskPlan | null;
  compactionSummary?: CompactedSessionSummary | null;
  gitAnchor?: CheckpointGitAnchor;
  completedSideEffectIds?: string[];
  priorCompletedSideEffectIds?: readonly string[];
  workspaceRoot: string;
  status?: "running" | "completed" | "aborted" | "failed";
  stopReason?: string;
  meta?: Record<string, unknown>;
}): CheckpointStepRecord {
  const snapshot = input.store.appendVerifiedStep(
    {
      step: input.step,
      messages: input.messages,
      tokenUsage: input.tokenUsage,
      ...(input.toolCalls ? { toolCalls: input.toolCalls } : {}),
      ...(input.toolResults ? { toolResults: input.toolResults } : {}),
      ...(input.taskPlan !== undefined ? { taskPlan: input.taskPlan } : {}),
      ...(input.compactionSummary !== undefined
        ? { compactionSummary: input.compactionSummary }
        : {}),
      ...(input.gitAnchor ? { gitAnchor: input.gitAnchor } : {}),
      ...(input.completedSideEffectIds
        ? { completedSideEffectIds: input.completedSideEffectIds }
        : {}),
      ...(input.meta ? { meta: input.meta } : {}),
    },
    {
      workspaceRoot: input.workspaceRoot,
      ...(input.priorCompletedSideEffectIds
        ? { priorCompletedSideEffectIds: input.priorCompletedSideEffectIds }
        : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.stopReason ? { stopReason: input.stopReason } : {}),
    },
  );
  return snapshot.state;
}
