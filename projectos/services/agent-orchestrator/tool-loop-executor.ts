import { resolve } from "node:path";

import {
  ExecutorCapabilitiesSchema,
  ExecutorResultSchema,
  type ExecutorProposal,
  type ExecutorResult,
  type ExecutorTask,
} from "../../contracts/executor-adapter.js";
import type { AgentRunEvent } from "../../contracts/events.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import type { CapabilityContext, ToolPermissionRule } from "../../contracts/tool-policy.js";
import type {
  ExecutorHandle,
  HarnessHost,
  NodeExecutorAdapter,
} from "../harness/executor-adapter.js";
import { eventQueue, waitForHost } from "../harness/fake-executor.js";
import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
  applyHunksToText,
  runAgentToolLoop,
  type AgentToolDefinition,
  type AgentToolLoopBudget,
  type AgentToolLoopCheckpointOptions,
  type AgentToolLoopCommandSandboxOptions,
  type AgentToolLoopEvent,
  type AgentToolLoopGitSnapshotOptions,
  type AgentToolLoopModel,
  type AgentToolLoopStuckLoopOptions,
  type AgentToolLoopSubprocessWatchdogOptions,
  type PatchHunk,
} from "../agent-tool-loop/index.js";
import type { ProviderStreamDelta } from "../model-gateway/streaming.js";
import {
  TOOL_LOOP_EXECUTOR_ID,
  TOOL_LOOP_EXECUTOR_LABEL,
  streamingDeltasFromProviderDelta,
} from "./streaming-delta.js";

function now(): string {
  return new Date().toISOString();
}

export interface AgentToolLoopExecutorResolveModelInput {
  task: ExecutorTask;
  signal: AbortSignal;
  onDelta?: (delta: ProviderStreamDelta) => void;
}

export interface AgentToolLoopExecutorDurabilityOptions {
  /**
   * When true (default), arm AG-07 checkpoint journal for the run and resume
   * from an existing verified checkpoint when one is present.
   */
  checkpoint?: boolean | AgentToolLoopCheckpointOptions;
  /** AG-08 stuck-loop breaker (default true for live Path A runs). */
  stuckLoop?: boolean | AgentToolLoopStuckLoopOptions;
  /** AG-08 hung subprocess watchdog (default true for live Path A runs). */
  subprocessWatchdog?: boolean | AgentToolLoopSubprocessWatchdogOptions;
  /**
   * AG-11 command sandbox. Default `soft` strictness — non-breaking for
   * typical eval shells while still hard-denying catastrophic argv.
   */
  commandSandbox?: boolean | AgentToolLoopCommandSandboxOptions;
  /**
   * AG-11 git snapshot guard. Default captures a pre-edit snapshot and
   * exposes the ref on failure (no auto-rollback unless configured).
   */
  gitSnapshot?: boolean | AgentToolLoopGitSnapshotOptions;
  /**
   * When false, leave all durability hooks off (unit-test / oracle path).
   * Default true so production Agent Tool Loop runs are durable.
   */
  enabled?: boolean;
}

export interface AgentToolLoopExecutorOptions {
  /**
   * Provide the model for this task. Desktop wires a gateway streaming bridge;
   * tests inject a deterministic scripted model.
   */
  resolveModel: (
    input: AgentToolLoopExecutorResolveModelInput,
  ) => AgentToolLoopModel | Promise<AgentToolLoopModel>;
  /** Absolute workspace root for the open project. */
  resolveWorkspaceRoot: (task: ExecutorTask) => string | undefined;
  resolveProjectOSRoot?: (task: ExecutorTask) => string | undefined;
  resolvePolicy?: (task: ExecutorTask) => CapabilityContext;
  resolvePermissionRules?: (task: ExecutorTask) => readonly ToolPermissionRule[];
  /** Live token / reasoning deltas (orchestrator StreamingDelta bus). */
  onStreamingDelta?: (event: StreamingDeltaEvent) => void;
  /**
   * Forward selected AgentToolLoop run events (tool progress) onto the
   * orchestrator AgentRunEvent stream. Lifecycle frames owned by the
   * orchestrator (run_started / run_completed / apply_result) are filtered out.
   */
  onAgentRunEvent?: (event: AgentRunEvent) => void;
  budget?: AgentToolLoopBudget;
  auditDirectory?: string;
  /**
   * Live durability / safety wiring (AG-07/08/09/11). Enabled by default so
   * Path A runs checkpoint, break stuck loops, watchdog hung commands, and
   * enforce soft command sandbox + git snapshot capture.
   *
   * Pass `{ enabled: false }` to keep the legacy non-durable loop (tests).
   */
  durability?: AgentToolLoopExecutorDurabilityOptions;
}

const FORWARDED_RUN_EVENT_TYPES = new Set<AgentRunEvent["type"]>([
  "step_started",
  "step_completed",
  "step_failed",
  "file_read",
  "mcp_tool_call",
  "tool_policy_decision",
  "verification_result",
]);

/**
 * Path A AgentToolLoop as a selectable `NodeExecutorAdapter`.
 *
 * Mediation: replace the writing `edit_patch` builtin with an in-memory patch
 * so recoverable atomic renames cannot break the run's authorized file inode.
 * The adapter stages a harness proposal from the computed after-text; the
 * orchestrator remains the publisher.
 */
export class AgentToolLoopExecutorAdapter implements NodeExecutorAdapter {
  readonly id = TOOL_LOOP_EXECUTOR_ID;
  readonly label = TOOL_LOOP_EXECUTOR_LABEL;

  /** Per-run sinks installed by the orchestrator just before `start`. */
  private runSinks: {
    onStreamingDelta?: (event: StreamingDeltaEvent) => void;
    onAgentRunEvent?: (event: AgentRunEvent) => void;
  } = {};

  constructor(private readonly options: AgentToolLoopExecutorOptions) {}

  /** Bind live stream sinks for the upcoming `start` call (cleared when start settles). */
  attachRunSinks(sinks: {
    onStreamingDelta?: (event: StreamingDeltaEvent) => void;
    onAgentRunEvent?: (event: AgentRunEvent) => void;
  }): void {
    this.runSinks = sinks;
  }

  describe() {
    const durabilityEnabled = this.options.durability?.enabled !== false;
    return ExecutorCapabilitiesSchema.parse({
      modes: ["change", "debug"],
      roles: ["leaf"],
      structuredPlans: false,
      proposalExport: true,
      mediatedTools: true,
      cancellation: true,
      // AG-07 native resume is supported when durability checkpointing is armed.
      nativeResume: durabilityEnabled,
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
      const workspaceRoot = this.options.resolveWorkspaceRoot(task)?.trim();
      if (!workspaceRoot) {
        return failed(
          `${this.label} needs a workspace root (open a project before selecting Agent Tool Loop)`,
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
      const proposedAfter: { value: string | undefined } = { value: undefined };

      const emitStreaming = (event: StreamingDeltaEvent): void => {
        this.runSinks.onStreamingDelta?.(event);
        this.options.onStreamingDelta?.(event);
      };
      const onDelta = (delta: ProviderStreamDelta): void => {
        for (const event of streamingDeltasFromProviderDelta(task.runId, delta)) {
          emitStreaming(event);
        }
      };

      let model: AgentToolLoopModel;
      try {
        model = await this.options.resolveModel({
          task,
          signal: controller.signal,
          onDelta,
        });
      } catch (error) {
        return failed(
          error instanceof Error ? error.message : String(error),
        );
      }

      const policy =
        this.options.resolvePolicy?.(task) ??
        defaultPolicyForTask(task);
      const permissionRules = this.options.resolvePermissionRules?.(task) ?? [];
      const projectOSRoot =
        this.options.resolveProjectOSRoot?.(task) ??
        resolve(workspaceRoot, ".projectos");

      queue.push({
        type: "progress",
        taskId: task.taskId,
        message: `${this.label} running`,
        timestamp: now(),
      });

      const durabilityOpts = resolveExecutorDurability(this.options.durability);

      const loopResult = await runAgentToolLoop({
        workspaceRoot,
        projectId: task.projectId,
        runId: task.runId,
        projectOSRoot,
        userPrompt: buildLeafPrompt(task, path),
        model,
        policy,
        permissionRules,
        signal: controller.signal,
        sandboxApprovalResolved: true,
        policyAskResolved: true,
        tools: [createMediatedEditPatchTool(path, before, proposedAfter)],
        ...(this.options.auditDirectory
          ? { auditDirectory: this.options.auditDirectory }
          : {}),
        ...(this.options.budget ? { budget: this.options.budget } : {}),
        ...durabilityOpts,
        onEvent: (event) => this.handleLoopEvent(task, queue, event),
      });

      if (controller.signal.aborted || loopResult.status === "aborted") {
        return cancelled();
      }
      if (loopResult.status === "failed") {
        return failed(loopResult.error || `${this.label} failed`);
      }
      if (loopResult.status === "budget_exhausted") {
        return failed(
          `${this.label} stopped: ${loopResult.stopReason || "budget exhausted"}`,
        );
      }

      const after = proposedAfter.value;
      if (after === undefined || after === before) {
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
      queue.push({
        type: "task_completed",
        taskId: task.taskId,
        timestamp: now(),
      });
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

  private handleLoopEvent(
    task: ExecutorTask,
    queue: ReturnType<typeof eventQueue>,
    event: AgentToolLoopEvent,
  ): void {
    switch (event.kind) {
      case "turn_started":
        queue.push({
          type: "progress",
          taskId: task.taskId,
          message: `${this.label} turn ${event.turn}`,
          timestamp: event.timestamp,
        });
        break;
      case "tool_call":
        queue.push({
          type: "progress",
          taskId: task.taskId,
          message: `tool ${event.toolName}`,
          timestamp: event.timestamp,
        });
        break;
      case "tool_result":
        queue.push({
          type: "progress",
          taskId: task.taskId,
          message: event.ok
            ? `tool ${event.toolName} finished`
            : `tool ${event.toolName} failed`,
          timestamp: event.timestamp,
        });
        break;
      case "checkpoint":
        queue.push({
          type: "progress",
          taskId: task.taskId,
          message: event.resumed
            ? `resumed from checkpoint step ${event.step}`
            : `checkpoint step ${event.step}`,
          timestamp: event.timestamp,
        });
        break;
      case "stuck_loop":
        queue.push({
          type: "progress",
          taskId: task.taskId,
          message:
            event.intervention.kind === "halt"
              ? "stuck_loop halt"
              : "stuck_loop recovery hint",
          timestamp: event.timestamp,
        });
        break;
      case "git_snapshot":
        queue.push({
          type: "progress",
          taskId: task.taskId,
          message: event.snapshotId
            ? `git snapshot ${event.action}: ${event.snapshotId}`
            : `git snapshot ${event.action}`,
          timestamp: event.timestamp,
        });
        break;
      case "run_event":
        if (FORWARDED_RUN_EVENT_TYPES.has(event.event.type)) {
          this.runSinks.onAgentRunEvent?.(event.event);
          this.options.onAgentRunEvent?.(event.event);
        }
        break;
      default:
        break;
    }
  }
}

/**
 * Map executor durability config → AgentToolLoop options.
 * Default: all V4-1 hooks armed with safe (non-breaking) sandbox strictness.
 */
function resolveExecutorDurability(
  durability: AgentToolLoopExecutorDurabilityOptions | undefined,
): {
  checkpoint?: boolean | AgentToolLoopCheckpointOptions;
  stuckLoop?: boolean | AgentToolLoopStuckLoopOptions;
  subprocessWatchdog?: boolean | AgentToolLoopSubprocessWatchdogOptions;
  commandSandbox?: boolean | AgentToolLoopCommandSandboxOptions;
  gitSnapshot?: boolean | AgentToolLoopGitSnapshotOptions;
} {
  if (durability?.enabled === false) {
    return {};
  }

  const checkpoint: boolean | AgentToolLoopCheckpointOptions =
    durability?.checkpoint === undefined
      ? { enabled: true, resume: true }
      : durability.checkpoint === true
        ? { enabled: true, resume: true }
        : durability.checkpoint === false
          ? false
          : {
              enabled: durability.checkpoint.enabled !== false,
              resume: durability.checkpoint.resume !== false,
              ...(durability.checkpoint.stateDirectory
                ? { stateDirectory: durability.checkpoint.stateDirectory }
                : {}),
              ...(durability.checkpoint.store
                ? { store: durability.checkpoint.store }
                : {}),
              ...(durability.checkpoint.rollbackToStep !== undefined
                ? { rollbackToStep: durability.checkpoint.rollbackToStep }
                : {}),
            };

  return {
    checkpoint,
    stuckLoop: durability?.stuckLoop ?? true,
    subprocessWatchdog: durability?.subprocessWatchdog ?? true,
    commandSandbox:
      durability?.commandSandbox ??
      ({ enabled: true, strictness: "soft" } satisfies AgentToolLoopCommandSandboxOptions),
    gitSnapshot:
      durability?.gitSnapshot ??
      ({
        enabled: true,
        captureOnStart: true,
        rollbackOnFailure: false,
      } satisfies AgentToolLoopGitSnapshotOptions),
  };
}

function defaultPolicyForTask(task: ExecutorTask): CapabilityContext {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: task.allowedWritePaths,
    }),
    allowedReadPaths: [...task.allowedReadPaths],
  };
}

/**
 * In-memory edit_patch that replaces the writing builtin. Keeps the authorized
 * file inode intact while still letting the model drive patch arguments.
 */
function createMediatedEditPatchTool(
  allowedPath: string,
  original: string,
  proposedAfter: { value: string | undefined },
): AgentToolDefinition {
  const base = proposedAfter.value ?? original;
  return {
    name: "edit_patch",
    description:
      "Apply a targeted str_replace / multi-hunk patch with uniqueness checks. " +
      "Edits are staged for harness review (not written directly).",
    readOnly: false,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        hunks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              oldText: { type: "string" },
              newText: { type: "string" },
              replaceAll: { type: "boolean" },
            },
            required: ["oldText", "newText"],
          },
        },
        contents: { type: "string" },
      },
      required: ["path"],
      additionalProperties: false,
    },
    execute: async (args) => {
      const path = typeof args.path === "string" ? args.path : "";
      if (path !== allowedPath) {
        return {
          ok: false,
          isError: true,
          content: `edit_patch may only modify '${allowedPath}'`,
        };
      }
      if (typeof args.contents === "string") {
        proposedAfter.value = args.contents;
        return {
          ok: true,
          content: `Staged full write for ${path} (${args.contents.length} chars)`,
          fileDiffs: [{
            path,
            diff: `--- a/${path}\n+++ b/${path}\n@@ staged @@\n`,
          }],
        };
      }
      const hunks = parseHunks(args.hunks);
      if (!hunks) {
        return {
          ok: false,
          isError: true,
          content: "edit_patch requires hunks[] or contents",
        };
      }
      const current = proposedAfter.value ?? base;
      const applied = applyHunksToText(current, hunks);
      if (!applied.ok) {
        return { ok: false, isError: true, content: applied.error };
      }
      proposedAfter.value = applied.next;
      return {
        ok: true,
        content: `Staged ${hunks.length} hunk(s) for ${path}`,
        fileDiffs: [{
          path,
          diff: `--- a/${path}\n+++ b/${path}\n@@ staged @@\n`,
        }],
      };
    },
  };
}

function parseHunks(value: unknown): PatchHunk[] | null {
  if (!Array.isArray(value)) return null;
  const hunks: PatchHunk[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.oldText !== "string" || typeof record.newText !== "string") {
      return null;
    }
    hunks.push({
      oldText: record.oldText,
      newText: record.newText,
      ...(record.replaceAll === true ? { replaceAll: true } : {}),
    });
  }
  return hunks;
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
  ]
    .filter((line, index, all) => !(line === "" && all[index - 1] === ""))
    .join("\n");
}

export { TOOL_LOOP_EXECUTOR_ID, TOOL_LOOP_EXECUTOR_LABEL };
