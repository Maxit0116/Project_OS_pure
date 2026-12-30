import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import {
  ExecutorCapabilitiesSchema,
  ExecutorResultSchema,
  type ExecutorProposal,
  type ExecutorResult,
  type ExecutorTask,
} from "../../contracts/executor-adapter.js";
import type { AgentRunEvent } from "../../contracts/events.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import type {
  ExecutorHandle,
  HarnessHost,
  NodeExecutorAdapter,
} from "../harness/executor-adapter.js";
import { eventQueue, waitForHost } from "../harness/fake-executor.js";
import type {
  CodingEngineId,
  CodingEnginePreference,
  CodingRuntimeSession,
  CodingRuntimeStreamEvent,
  RuntimeRunResult,
} from "../harness/runtime-adapters/types.js";
import {
  parseCodingAdapterCheckpoint,
  type CodingAdapterCheckpoint,
} from "./coding-adapter-checkpoint.js";
import type { CodingApprovalRegistry } from "./coding-approval-registry.js";
import { bridgeCodingStreamEvent } from "./coding-engine-bridge.js";

function now(): string {
  return new Date().toISOString();
}

export interface CodingEngineExecutorOptions {
  /**
   * Registry / picker id. Concrete engines use their `engineId`; auto-select
   * uses `"auto"`.
   */
  id: string;
  label: string;
  preference: CodingEnginePreference;
  /**
   * Resolve the session for this preference. For `"auto"`, return the
   * currently preferred healthy engine (may change between runs). For an
   * explicit engine, return that session when registered.
   */
  resolveSession: (
    preference: CodingEnginePreference,
    engineKind?: CodingEngineId,
  ) => CodingRuntimeSession | undefined;
  resolveWorkspaceRoot?: (task: ExecutorTask) => string | undefined;
  approvalRegistry?: CodingApprovalRegistry;
  /**
   * Load prior coding checkpoint so follow-ups call `resumeSession`.
   * Prefer durable `adapterCheckpoint` from LocalApi / orchestrator.
   */
  loadCodingCheckpoint?: (
    task: ExecutorTask,
  ) => CodingAdapterCheckpoint | undefined;
  /** Persist sessionId + engineKind after (or during) a run. */
  persistCodingCheckpoint?: (
    task: ExecutorTask,
    checkpoint: CodingAdapterCheckpoint,
  ) => void;
  /** Approval wait timeout override (tests). */
  approvalTimeoutMs?: number;
}

/**
 * Bridges a Path C {@link CodingRuntimeSession} into the harness
 * `NodeExecutorAdapter` slot used by agent-orchestrator.
 *
 * Mediation matches ExternalCliExecutorAdapter: snapshot the allowed write
 * path, let the engine mutate disk, restore original bytes, stage a proposal
 * so the orchestrator remains the publisher.
 */
export class CodingEngineExecutorAdapter implements NodeExecutorAdapter {
  readonly id: string;
  readonly label: string;

  private runSinks: {
    onStreamingDelta?: (event: StreamingDeltaEvent) => void;
    onAgentRunEvent?: (event: AgentRunEvent) => void;
  } = {};

  constructor(private readonly options: CodingEngineExecutorOptions) {
    this.id = options.id;
    this.label = options.label;
  }

  /** Bind live stream sinks for the upcoming `start` call. */
  attachRunSinks(sinks: {
    onStreamingDelta?: (event: StreamingDeltaEvent) => void;
    onAgentRunEvent?: (event: AgentRunEvent) => void;
  }): void {
    this.runSinks = sinks;
  }

  describe() {
    return ExecutorCapabilitiesSchema.parse({
      modes: ["change", "debug"],
      roles: ["leaf"],
      structuredPlans: false,
      proposalExport: true,
      mediatedTools: true,
      cancellation: true,
      nativeResume: true,
      usage: "reported",
      thinkingDepths: ["off", "low", "medium", "high"],
    });
  }

  async start(task: ExecutorTask, host: HarnessHost): Promise<ExecutorHandle> {
    const queue = eventQueue();
    const controller = new AbortController();
    let cancelReason = "";

    const cancelled = (): ExecutorResult => {
      this.options.approvalRegistry?.cancelRun(task.runId, cancelReason || "cancelled");
      queue.push({
        type: "task_cancelled",
        taskId: task.taskId,
        reason: cancelReason || "cancelled",
        timestamp: now(),
      });
      return ExecutorResultSchema.parse({
        outcome: "cancelled",
        taskId: task.taskId,
        reason: cancelReason || "cancelled",
      });
    };
    const failed = (reason: string): ExecutorResult => {
      this.options.approvalRegistry?.cancelRun(task.runId, reason);
      queue.push({
        type: "task_failed",
        taskId: task.taskId,
        reason,
        timestamp: now(),
      });
      return ExecutorResultSchema.parse({
        outcome: "failed",
        taskId: task.taskId,
        reason,
      });
    };

    const result = (async (): Promise<ExecutorResult> => {
      queue.push({ type: "task_started", taskId: task.taskId, timestamp: now() });
      if (task.role !== "leaf" || task.allowedWritePaths.length !== 1) {
        return failed(`${this.label} edits exactly one selected file`);
      }
      const path = task.allowedWritePaths[0]!;
      const cwd = resolveWorkspaceRoot(task, this.options.resolveWorkspaceRoot);
      if (!cwd) {
        return failed(
          `${this.label} needs a workspace root (open a project before selecting a coding engine)`,
        );
      }

      const prior = this.options.loadCodingCheckpoint?.(task);
      const resumeEngineKind = prior?.engineKind;
      const resumeSessionId = prior?.sessionId?.trim() || undefined;

      const session = this.options.resolveSession(
        this.options.preference,
        resumeEngineKind,
      );
      if (!session) {
        return failed(
          `${this.label} has no healthy coding runtime available`,
        );
      }

      queue.push({
        type: "progress",
        taskId: task.taskId,
        message: `${this.label} reading ${path}`,
        timestamp: now(),
      });
      const beforeRead = await waitForHost(
        host.readSource({ taskId: task.taskId, path }),
        controller.signal,
      );
      if (beforeRead.kind === "cancelled") return cancelled();
      const before = beforeRead.value.content;
      const absolutePath = isAbsolute(path) ? path : resolve(cwd, path);

      const prompt = buildLeafPrompt(task, path);
      queue.push({
        type: "progress",
        taskId: task.taskId,
        message: resumeSessionId
          ? `${session.label} resuming session ${resumeSessionId}`
          : `${session.label} running`,
        timestamp: now(),
      });

      let after = before;
      let runResult: RuntimeRunResult | undefined;
      try {
        const onEvent = (event: CodingRuntimeStreamEvent): void => {
          const message = bridgeCodingStreamEvent(task.runId, event, this.runSinks);
          if (message) {
            queue.push({
              type: "progress",
              taskId: task.taskId,
              message,
              timestamp: now(),
            });
          }
          if (event.type === "session_id" || (event.type === "done" && event.sessionId)) {
            const sessionId =
              event.type === "session_id" ? event.sessionId : event.sessionId!;
            this.persistMeta(task, session.engineId, sessionId);
          }
          if (event.type === "done" && event.usage) {
            queue.push({
              type: "usage",
              taskId: task.taskId,
              usage: {
                ...(event.usage.inputTokens !== undefined
                  ? { inputTokens: event.usage.inputTokens }
                  : {}),
                ...(event.usage.outputTokens !== undefined
                  ? { outputTokens: event.usage.outputTokens }
                  : {}),
                ...(event.usage.durationMs !== undefined
                  ? { durationMs: event.usage.durationMs }
                  : {}),
              },
              timestamp: now(),
            });
          }
        };

        const onApprovalRequest = this.options.approvalRegistry
          ? (request: Parameters<
              NonNullable<
                Parameters<CodingRuntimeSession["run"]>[0]["onApprovalRequest"]
              >
            >[0]) =>
              this.options.approvalRegistry!.waitForDecision(task.runId, request, {
                ...(this.options.approvalTimeoutMs !== undefined
                  ? { timeoutMs: this.options.approvalTimeoutMs }
                  : {}),
                signal: controller.signal,
              })
          : undefined;

        const runInput = {
          prompt,
          worktree: { cwd },
          signal: controller.signal,
          onEvent,
          ...(onApprovalRequest ? { onApprovalRequest } : {}),
        };

        runResult =
          resumeSessionId
            ? await session.resumeSession(resumeSessionId, prompt, {
                worktree: { cwd },
                signal: controller.signal,
                onEvent,
                ...(onApprovalRequest ? { onApprovalRequest } : {}),
              })
            : await session.run(runInput);

        if (runResult.sessionId) {
          this.persistMeta(task, session.engineId, runResult.sessionId);
        } else {
          this.persistMeta(task, session.engineId);
        }

        if (controller.signal.aborted || runResult.cancelled) return cancelled();
        if (runResult.timedOut) return failed(`${session.label} timed out`);
        if (!runResult.ok) {
          return failed(runResult.errorMessage || `${session.label} failed`);
        }

        try {
          after = readFileSync(absolutePath, "utf8");
        } catch (error) {
          return failed(
            `Could not read '${path}' after ${session.label}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      } finally {
        try {
          writeFileSync(absolutePath, before, "utf8");
        } catch {
          // Host snapshot check will reject a mismatched before if restore fails.
        }
      }

      if (after === before) {
        // Builtin stub / engines that only stream text without editing still
        // need a proposal — fail closed unless the file changed.
        return failed(`${session.label} finished without changing '${path}'`);
      }

      const proposal: ExecutorProposal = {
        proposalId: `proposal_${task.taskId}`,
        taskId: task.taskId,
        diff: {
          runId: task.runId,
          summary: `${session.label} proposed changes to ${path}`,
          files: [{ path, changeType: "modify", before, after }],
        },
      };
      queue.push({
        type: "proposal_ready",
        taskId: task.taskId,
        proposalId: proposal.proposalId,
        timestamp: now(),
      });
      const submitted = await waitForHost(
        host.submitProposal(proposal, { signal: controller.signal }),
        controller.signal,
      );
      if (submitted.kind === "cancelled") return cancelled();
      if (!submitted.value.accepted) {
        return failed(submitted.value.reason ?? "proposal rejected by harness");
      }
      queue.push({ type: "task_completed", taskId: task.taskId, timestamp: now() });
      return ExecutorResultSchema.parse({
        outcome: "completed",
        taskId: task.taskId,
        proposal,
      });
    })()
      .catch((error): ExecutorResult => {
        if (controller.signal.aborted) return cancelled();
        return failed(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        this.runSinks = {};
        queue.close();
      });

    return {
      events: queue.read(),
      result,
      async cancel(reason: string) {
        cancelReason = reason;
        controller.abort(reason);
      },
    };
  }

  private persistMeta(
    task: ExecutorTask,
    engineKind: CodingEngineId,
    sessionId?: string,
  ): void {
    if (!this.options.persistCodingCheckpoint) return;
    const prior = parseCodingAdapterCheckpoint(
      this.options.loadCodingCheckpoint?.(task),
    );
    this.options.persistCodingCheckpoint(task, {
      kind: "coding_engine",
      engineKind,
      ...(sessionId
        ? { sessionId }
        : prior?.sessionId
          ? { sessionId: prior.sessionId }
          : {}),
      preference: this.options.preference,
      updatedAt: now(),
    });
  }
}

function resolveWorkspaceRoot(
  task: ExecutorTask,
  resolveFn?: (task: ExecutorTask) => string | undefined,
): string | undefined {
  const fromFn = resolveFn?.(task)?.trim();
  if (fromFn) return fromFn;
  const fromEnv = process.env.PROJECTOS_WORKSPACE_ROOT?.trim();
  if (fromEnv) return fromEnv;
  return undefined;
}

function buildLeafPrompt(task: ExecutorTask, path: string): string {
  const acceptance =
    task.acceptanceCriteria.length > 0
      ? `\nAcceptance criteria:\n${task.acceptanceCriteria.map((item) => `- ${item}`).join("\n")}`
      : "";
  return [
    `Edit only this file: ${path}`,
    "Do not create, delete, or modify any other file.",
    "",
    task.objective.trim(),
    acceptance,
  ]
    .filter((line, index, all) => !(line === "" && all[index - 1] === ""))
    .join("\n");
}
