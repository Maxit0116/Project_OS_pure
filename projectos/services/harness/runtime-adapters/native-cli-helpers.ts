/**
 * Milestone X8-B — Shared wiring for Claude Code / Codex / ACP adapters:
 * worktree boundary enforcement, IO chunk emission, file-mutation summaries,
 * stall/heartbeat forwarding, and disconnect-resume scaffolding.
 */

import {
  checkpointFromEvents,
  runWithDisconnectResume,
} from "./disconnect-resume.js";
import { resolveStallTimeouts } from "./stall-watchdog.js";
import {
  assertWorktreeBoundary,
  findEscapingPathInToolInput,
  WorktreeBoundaryError,
} from "./worktree-boundary.js";
import {
  DEFAULT_IDLE_STALL_TIMEOUT_MS,
  DEFAULT_MAX_DISCONNECT_RETRIES,
  resolveWorktreeBinding,
  type RuntimeRunInput,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type WorktreeBinding,
} from "./types.js";
import type { RuntimeSessionAdapterId } from "./session-store.js";
import { persistCompletedSession } from "./session-store.js";

const IO_CHUNK_CAP = 4 * 1024;

export interface PreparedNativeCliRun {
  worktree: WorktreeBinding;
  workspaceRoot: string;
  idleStallTimeoutMs: number;
  heartbeatIntervalMs: number;
  emitIoChunks: boolean;
  maxDisconnectRetries: number;
}

/**
 * Validate worktree boundary and resolve X8-B stall / retry options.
 * Throws {@link WorktreeBoundaryError} on path escapes.
 */
export function prepareNativeCliRun(
  input: RuntimeRunInput,
  defaults?: {
    defaultIdleStallTimeoutMs?: number;
    defaultMaxDisconnectRetries?: number;
  },
): PreparedNativeCliRun {
  const binding = resolveWorktreeBinding(input);
  const workspaceRoot =
    input.workspaceRoot?.trim() ||
    binding.worktreePath?.trim() ||
    binding.cwd;
  const worktree = assertWorktreeBoundary({
    cwd: binding.cwd,
    workspaceRoot,
    worktree: binding,
  });
  const stall = resolveStallTimeouts({
    ...(input.idleStallTimeoutMs !== undefined
      ? { idleStallTimeoutMs: input.idleStallTimeoutMs }
      : {}),
    ...(input.heartbeatIntervalMs !== undefined
      ? { heartbeatIntervalMs: input.heartbeatIntervalMs }
      : {}),
    defaultIdleStallTimeoutMs:
      defaults?.defaultIdleStallTimeoutMs ?? DEFAULT_IDLE_STALL_TIMEOUT_MS,
  });
  const maxDisconnectRetries =
    input.maxDisconnectRetries !== undefined
      ? input.maxDisconnectRetries
      : (defaults?.defaultMaxDisconnectRetries ??
        DEFAULT_MAX_DISCONNECT_RETRIES);
  return {
    worktree,
    workspaceRoot,
    idleStallTimeoutMs: stall.idleStallTimeoutMs,
    heartbeatIntervalMs: stall.heartbeatIntervalMs,
    emitIoChunks: input.emitIoChunks === true,
    maxDisconnectRetries: Number.isFinite(maxDisconnectRetries)
      ? Math.max(0, Math.floor(maxDisconnectRetries))
      : DEFAULT_MAX_DISCONNECT_RETRIES,
  };
}

/**
 * Emit a fatal boundary error result without spawning.
 */
export function boundaryErrorResult(
  error: WorktreeBoundaryError,
  onEvent?: (event: RuntimeStreamEvent) => void,
): RuntimeRunResult {
  const event: RuntimeStreamEvent = {
    type: "error",
    message: error.message,
    fatal: true,
  };
  onEvent?.(event);
  onEvent?.({
    type: "diagnostic",
    message: error.message,
    code: error.code,
    severity: "error",
  });
  return {
    ok: false,
    cancelled: false,
    timedOut: false,
    exitCode: null,
    events: [event],
    errorMessage: error.message,
  };
}

/**
 * Wrap an emit function so file diffs accumulate into a mutation summary
 * flushed on demand (typically before `done`).
 */
export function createMutationSummaryTracker(emit: (event: RuntimeStreamEvent) => void): {
  observe: (event: RuntimeStreamEvent) => void;
  flush: () => void;
} {
  const paths = new Map<string, "add" | "update" | "delete">();
  return {
    observe: (event) => {
      if (
        event.type === "diff_preview" ||
        event.type === "file_diff" ||
        event.type === "file_edit" ||
        event.type === "file_change"
      ) {
        paths.set(event.path, event.kind);
      }
    },
    flush: () => {
      if (paths.size === 0) return;
      let added = 0;
      let updated = 0;
      let deleted = 0;
      for (const kind of paths.values()) {
        if (kind === "add") added += 1;
        else if (kind === "delete") deleted += 1;
        else updated += 1;
      }
      emit({
        type: "file_mutation_summary",
        added,
        updated,
        deleted,
        paths: [...paths.keys()],
      });
    },
  };
}

/**
 * Optionally emit capped stdout/stderr chunk events.
 */
export function emitIoChunk(
  emit: (event: RuntimeStreamEvent) => void,
  stream: "stdout" | "stderr",
  text: string,
  enabled: boolean,
): void {
  if (!enabled || !text) return;
  const clipped =
    text.length > IO_CHUNK_CAP ? `${text.slice(0, IO_CHUNK_CAP)}…` : text;
  emit(
    stream === "stdout"
      ? { type: "stdout_chunk", text: clipped }
      : { type: "stderr_chunk", text: clipped },
  );
}

/**
 * Deny an approval request whose tool input escapes the worktree root.
 * Returns a diagnostic message when denied, otherwise `undefined`.
 */
export function denyEscapingPermissionInput(
  root: string,
  toolInput: unknown,
): string | undefined {
  return findEscapingPathInToolInput(root, toolInput);
}

/**
 * Run an adapter attempt loop with disconnect-resume + checkpoint persistence.
 */
export async function runNativeCliWithRecovery(input: {
  runInput: RuntimeRunInput;
  workspaceRoot: string;
  adapter: RuntimeSessionAdapterId;
  persistSessions: boolean;
  maxDisconnectRetries: number;
  runOnce: (runInput: RuntimeRunInput) => Promise<RuntimeRunResult>;
  onEvent?: (event: RuntimeStreamEvent) => void;
}): Promise<RuntimeRunResult> {
  const result = await runWithDisconnectResume({
    input: input.runInput,
    maxDisconnectRetries: input.maxDisconnectRetries,
    ...(input.onEvent ? { emit: input.onEvent } : {}),
    persist: {
      workspaceRoot: input.workspaceRoot,
      adapter: input.adapter,
      enabled: input.persistSessions,
    },
    getSessionId: (runResult, runInput) =>
      runResult.sessionId ||
      runInput.resumeSessionId ||
      runInput.sessionId,
    withResumeSession: (runInput, sessionId) => ({
      ...runInput,
      sessionId,
      resumeSessionId: sessionId,
    }),
    runOnce: (runInput) => input.runOnce(runInput),
  });

  persistCompletedSession({
    workspaceRoot: input.workspaceRoot,
    adapter: input.adapter,
    ...(result.sessionId !== undefined ? { sessionId: result.sessionId } : {}),
    ok: result.ok,
    cancelled: result.cancelled,
    timedOut: Boolean(result.timedOut || result.stalled),
    persistSessions: input.persistSessions,
    checkpoint: checkpointFromEvents(result.events, result.sessionId),
  });

  return result;
}

export function stallErrorMessage(label: string, idleMs: number): string {
  return `${label} idle-stalled after ${idleMs}ms with no stdout/stderr`;
}
