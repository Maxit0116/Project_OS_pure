/**
 * Crash & step resume for durable AgentToolLoop checkpoints (AG-07).
 *
 * `nativeResume` loads the last verified checkpoint (or rolls back to step N),
 * reconstructs loop state, and continues without re-running completed mutating
 * side effects.
 */

import { CheckpointStore, resolveRunStateDirectory } from "./store.js";
import type {
  CheckpointSnapshot,
  CheckpointStepRecord,
  CheckpointTokenUsage,
  NativeResumeContinueResult,
  NativeResumeOptions,
  NativeResumeResult,
} from "./types.js";

export class CheckpointResumeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckpointResumeError";
  }
}

function emptyUsage(): CheckpointTokenUsage {
  return { inputTokens: 0, outputTokens: 0, toolCalls: 0 };
}

function buildSnapshotFromStep(
  runId: string,
  step: CheckpointStepRecord,
  completedSideEffectIds: string[],
  extras?: {
    projectId?: string;
    workspaceRoot?: string;
    status?: CheckpointSnapshot["status"];
    stopReason?: string;
  },
): CheckpointSnapshot {
  const snapshot: CheckpointSnapshot = {
    version: 1,
    runId,
    lastVerifiedStep: step.step,
    updatedAt: step.verifiedAt,
    state: step,
    completedSideEffectIds,
    status: extras?.status ?? "running",
  };
  if (extras?.projectId !== undefined) snapshot.projectId = extras.projectId;
  if (extras?.workspaceRoot !== undefined) {
    snapshot.workspaceRoot = extras.workspaceRoot;
  }
  if (extras?.stopReason !== undefined) snapshot.stopReason = extras.stopReason;
  return snapshot;
}

/**
 * Load durable state for a run and prepare a resume context.
 * Does not execute the continuation — use `nativeResume` for that.
 */
export function loadResumeState(
  runId: string,
  options: {
    workspaceRoot?: string;
    stateDirectory?: string;
    projectId?: string;
    store?: CheckpointStore;
    rollbackToStep?: number;
  } = {},
): {
  store: CheckpointStore;
  step: CheckpointStepRecord;
  snapshot: CheckpointSnapshot;
  completedSideEffectIds: string[];
  resumeAfterStep: number;
  nextStep: number;
} {
  const store =
    options.store ??
    new CheckpointStore({
      runId,
      ...(options.workspaceRoot !== undefined
        ? { workspaceRoot: options.workspaceRoot }
        : {}),
      ...(options.stateDirectory !== undefined
        ? { stateDirectory: options.stateDirectory }
        : {}),
      ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
    });

  if (store.runId !== runId) {
    throw new CheckpointResumeError(
      `Store runId mismatch: expected ${runId}, got ${store.runId}`,
    );
  }

  const loaded = store.loadVerifiedCheckpoint(options.rollbackToStep);
  if (!loaded.step) {
    const hint =
      options.rollbackToStep !== undefined
        ? `rollbackToStep=${options.rollbackToStep}`
        : "latest";
    throw new CheckpointResumeError(
      `No verified checkpoint found for run ${runId} (${hint})`,
    );
  }

  const resumeAfterStep = loaded.step.step;
  const completedSideEffectIds = store.collectCompletedSideEffectIds(
    resumeAfterStep,
  );

  // When rolling back, ignore snapshot side effects beyond the target step.
  const filteredIds =
    options.rollbackToStep !== undefined
      ? store
          .loadJournal()
          .steps.filter((entry) => entry.step <= resumeAfterStep)
          .flatMap((entry) => entry.completedSideEffectIds ?? [])
      : completedSideEffectIds;

  const uniqueIds = [...new Set(filteredIds)];

  const snapshot =
    loaded.snapshot &&
    loaded.snapshot.lastVerifiedStep === resumeAfterStep &&
    options.rollbackToStep === undefined
      ? loaded.snapshot
      : buildSnapshotFromStep(runId, loaded.step, uniqueIds, {
          ...(options.projectId !== undefined
            ? { projectId: options.projectId }
            : loaded.snapshot?.projectId !== undefined
              ? { projectId: loaded.snapshot.projectId }
              : {}),
          ...(options.workspaceRoot !== undefined
            ? { workspaceRoot: options.workspaceRoot }
            : loaded.snapshot?.workspaceRoot !== undefined
              ? { workspaceRoot: loaded.snapshot.workspaceRoot }
              : {}),
          status: "running",
        });

  return {
    store,
    step: loaded.step,
    snapshot,
    completedSideEffectIds: uniqueIds,
    resumeAfterStep,
    nextStep: resumeAfterStep + 1,
  };
}

/**
 * Resume a long-running agent session from durable checkpoints.
 *
 * The provided `continueFrom` callback receives reconstructed loop state and a
 * set of already-completed mutating side-effect ids. Implementations must skip
 * those ids to guarantee zero duplicate side effects after a crash.
 */
export async function nativeResume(
  runId: string,
  options: NativeResumeOptions,
): Promise<NativeResumeResult> {
  if (options.signal?.aborted) {
    return {
      runId,
      resumedFromStep: 0,
      nextStep: 1,
      status: "aborted",
      stopReason: "aborted_before_resume",
      lastVerifiedStep: 0,
      completedSideEffectIds: [],
      executedSideEffectIds: [],
      duplicateSideEffectsAvoided: 0,
      error: "Aborted before resume",
    };
  }

  const prepared = loadResumeState(runId, {
    ...(options.workspaceRoot !== undefined
      ? { workspaceRoot: options.workspaceRoot }
      : {}),
    ...(options.stateDirectory !== undefined
      ? { stateDirectory: options.stateDirectory }
      : {}),
    ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
    ...(options.store ? { store: options.store } : {}),
    ...(options.rollbackToStep !== undefined
      ? { rollbackToStep: options.rollbackToStep }
      : {}),
  });

  const completedSet = new Set(prepared.completedSideEffectIds);
  const duplicateSideEffectsAvoided = completedSet.size;

  let continueResult: NativeResumeContinueResult;
  try {
    continueResult = await options.continueFrom({
      runId,
      resumeAfterStep: prepared.resumeAfterStep,
      nextStep: prepared.nextStep,
      messages: prepared.step.messages,
      taskPlan: prepared.step.taskPlan ?? null,
      compactionSummary: prepared.step.compactionSummary ?? null,
      tokenUsage: prepared.step.tokenUsage ?? emptyUsage(),
      ...(prepared.step.gitAnchor !== undefined
        ? { gitAnchor: prepared.step.gitAnchor }
        : {}),
      completedSideEffectIds: completedSet,
      snapshot: prepared.snapshot,
      store: prepared.store,
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      runId,
      resumedFromStep: prepared.resumeAfterStep,
      nextStep: prepared.nextStep,
      status: "failed",
      stopReason: "continue_threw",
      lastVerifiedStep: prepared.resumeAfterStep,
      completedSideEffectIds: prepared.completedSideEffectIds,
      executedSideEffectIds: [],
      duplicateSideEffectsAvoided,
      error: message,
    };
  }

  const executed = continueResult.executedSideEffectIds ?? [];
  for (const id of executed) {
    if (completedSet.has(id)) {
      throw new CheckpointResumeError(
        `Duplicate mutating side effect on resume: ${id}`,
      );
    }
  }

  const mergedIds = [...prepared.completedSideEffectIds, ...executed];

  // Persist terminal status on the latest snapshot when the continuation ends.
  if (
    continueResult.status === "completed" ||
    continueResult.status === "aborted" ||
    continueResult.status === "failed"
  ) {
    prepared.store.markStatus({
      status: continueResult.status,
      completedSideEffectIds: executed,
      ...(continueResult.stopReason !== undefined
        ? { stopReason: continueResult.stopReason }
        : {}),
    });
  }

  const result: NativeResumeResult = {
    runId,
    resumedFromStep: prepared.resumeAfterStep,
    nextStep: prepared.nextStep,
    status: continueResult.status,
    lastVerifiedStep: continueResult.lastVerifiedStep,
    completedSideEffectIds: mergedIds,
    executedSideEffectIds: executed,
    duplicateSideEffectsAvoided,
  };
  if (continueResult.stopReason !== undefined) {
    result.stopReason = continueResult.stopReason;
  }
  if (continueResult.error !== undefined) {
    result.error = continueResult.error;
  }
  return result;
}

/**
 * Helper for continueFrom implementations: skip a mutating action when its
 * side-effect id was already verified on disk.
 */
export function shouldSkipSideEffect(
  completedSideEffectIds: ReadonlySet<string>,
  sideEffectId: string,
): boolean {
  return completedSideEffectIds.has(sideEffectId);
}

export { resolveRunStateDirectory };
