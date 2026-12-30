import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import {
  ExecutorCapabilitiesSchema,
  ExecutorResultSchema,
  type ExecutorProposal,
  type ExecutorResult,
  type ExecutorTask,
} from "../../../contracts/executor-adapter.js";
import type {
  ExecutorHandle,
  HarnessHost,
  NodeExecutorAdapter,
} from "../executor-adapter.js";
import { eventQueue, waitForHost } from "../fake-executor.js";
import type { RuntimeAdapter, RuntimeStreamEvent } from "./types.js";

function now(): string {
  return new Date().toISOString();
}

function progressFromEvent(event: RuntimeStreamEvent): string | undefined {
  switch (event.type) {
    case "text_delta":
      return event.text.slice(0, 240);
    case "reasoning_delta":
      return `thinking: ${event.text.slice(0, 200)}`;
    case "tool_start":
      return `tool ${event.name}`;
    case "tool_result":
      return event.isError
        ? `tool ${event.name ?? event.toolCallId} failed`
        : `tool ${event.name ?? event.toolCallId} finished`;
    case "diff_preview":
      return `diff ${event.kind} ${event.path}`;
    case "file_change":
      return `${event.kind} ${event.path}`;
    case "approval_request":
      return `approval ${event.toolName}`;
    case "session_id":
      return `session ${event.sessionId}`;
    case "error":
      return event.message.slice(0, 240);
    default:
      return undefined;
  }
}

export interface ExternalCliExecutorOptions {
  /**
   * Resolve the workspace root used as the CLI `cwd`. Prefer an absolute path
   * from the open project; falls back to `PROJECTOS_WORKSPACE_ROOT` then cwd.
   */
  resolveWorkspaceRoot?: () => string | undefined;
}

/**
 * Bridges a {@link RuntimeAdapter} into the harness `NodeExecutorAdapter` slot.
 *
 * Mediation: snapshot the single allowed write path, let the CLI mutate disk,
 * read the after content, restore the original bytes, then stage a proposal so
 * the orchestrator remains the publisher.
 */
export class ExternalCliExecutorAdapter implements NodeExecutorAdapter {
  readonly id: string;
  readonly label: string;

  constructor(
    private readonly runtime: RuntimeAdapter,
    private readonly options: ExternalCliExecutorOptions = {},
  ) {
    this.id = runtime.id;
    this.label = runtime.label;
  }

  describe() {
    return ExecutorCapabilitiesSchema.parse({
      modes: ["change", "debug"],
      roles: ["leaf"],
      structuredPlans: false,
      proposalExport: true,
      mediatedTools: true,
      cancellation: true,
      nativeResume: typeof this.runtime.resumeSession === "function",
      usage: "reported",
      thinkingDepths: ["off", "low", "medium", "high"],
    });
  }

  async start(task: ExecutorTask, host: HarnessHost): Promise<ExecutorHandle> {
    const queue = eventQueue();
    const controller = new AbortController();
    let cancelReason = "";
    const cancelled = (): ExecutorResult => {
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
      const cwd = resolveWorkspaceRoot(this.options.resolveWorkspaceRoot);
      if (!cwd) {
        return failed(
          `${this.label} needs a workspace root (set PROJECTOS_WORKSPACE_ROOT or pass resolveWorkspaceRoot)`,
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
        message: `${this.label} running`,
        timestamp: now(),
      });

      let after = before;
      try {
        const run = await this.runtime.run({
          cwd,
          prompt,
          signal: controller.signal,
          onEvent: (event) => {
            const message = progressFromEvent(event);
            if (message) {
              queue.push({
                type: "progress",
                taskId: task.taskId,
                message,
                timestamp: now(),
              });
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
          },
        });

        if (controller.signal.aborted || run.cancelled) return cancelled();
        if (run.timedOut) return failed(`${this.label} timed out`);
        if (!run.ok) {
          return failed(run.errorMessage || `${this.label} failed`);
        }

        try {
          after = readFileSync(absolutePath, "utf8");
        } catch (error) {
          return failed(
            `Could not read '${path}' after ${this.label}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      } finally {
        // Restore the pre-run snapshot so publication stays with the harness.
        try {
          writeFileSync(absolutePath, before, "utf8");
        } catch {
          // If restore fails, still attempt to stage; the host snapshot check
          // will reject a mismatched `before`.
        }
      }

      if (after === before) {
        return failed(`${this.label} finished without changing '${path}'`);
      }

      const proposal: ExecutorProposal = {
        proposalId: `proposal_${task.taskId}`,
        taskId: task.taskId,
        diff: {
          runId: task.runId,
          summary: `${this.label} proposed changes to ${path}`,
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
      .finally(() => queue.close());

    return {
      events: queue.read(),
      result,
      async cancel(reason: string) {
        cancelReason = reason;
        controller.abort(reason);
      },
    };
  }
}

function resolveWorkspaceRoot(
  resolveFn?: () => string | undefined,
): string | undefined {
  const fromFn = resolveFn?.()?.trim();
  if (fromFn) return fromFn;
  const fromEnv = process.env.PROJECTOS_WORKSPACE_ROOT?.trim();
  if (fromEnv) return fromEnv;
  return undefined;
}

function buildLeafPrompt(task: ExecutorTask, path: string): string {
  const acceptance = task.acceptanceCriteria.length > 0
    ? `\nAcceptance criteria:\n${task.acceptanceCriteria.map((item) => `- ${item}`).join("\n")}`
    : "";
  return [
    `Edit only this file: ${path}`,
    "Do not create, delete, or modify any other file.",
    "",
    task.objective.trim(),
    acceptance,
  ].filter((line, index, all) => !(line === "" && all[index - 1] === "")).join("\n");
}
