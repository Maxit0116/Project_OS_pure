import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import {
  ExecutorCapabilitiesSchema,
  ExecutorResultSchema,
  type ExecutorProposal,
  type ExecutorResult,
  type ExecutorTask,
} from "../../contracts/executor-adapter.js";
import type { CapabilityContext } from "../../contracts/tool-policy.js";
import { writeCapabilityContext } from "../harness/tool-policy.js";
import type {
  ExecutorHandle,
  HarnessHost,
  NodeExecutorAdapter,
} from "../harness/executor-adapter.js";
import { eventQueue, waitForHost } from "../harness/fake-executor.js";
import { runAgentToolLoop } from "../agent-tool-loop/index.js";
import type {
  AgentToolLoopEvent,
  AgentToolLoopModel,
  AgentToolLoopOptions,
  AgentToolLoopResult,
} from "../agent-tool-loop/types.js";
import type { ProviderStreamDelta } from "../model-gateway/streaming.js";
import {
  providerDeltaToStreamingEvent,
  toolLoopEventProgressMessage,
  type StreamingDeltaHub,
} from "./tool-loop-streaming.js";

export const TOOL_LOOP_EXECUTOR_ID = "tool-loop";
export const TOOL_LOOP_EXECUTOR_LABEL = "Agent Tool Loop";

function now(): string {
  return new Date().toISOString();
}

export interface AgentToolLoopExecutorCreateModelInput {
  task: ExecutorTask;
  signal: AbortSignal;
  onDelta: (delta: ProviderStreamDelta) => void;
}

export interface AgentToolLoopExecutorOptions {
  /**
   * Build the model used for this leaf run. Production wires ModelGateway
   * streaming; tests inject a deterministic fake.
   */
  createModel: (
    input: AgentToolLoopExecutorCreateModelInput,
  ) => AgentToolLoopModel | Promise<AgentToolLoopModel>;
  /** Resolve the open project root used as AgentToolLoop workspaceRoot. */
  resolveWorkspaceRoot?: (task: ExecutorTask) => string | undefined;
  /** Optional streaming fan-out into LocalApi / orchestrator IPC. */
  streamingHub?: StreamingDeltaHub;
  /** Override policy construction (tests). */
  resolvePolicy?: (task: ExecutorTask) => CapabilityContext;
  /** Override the loop entry (tests). */
  runLoop?: (
    options: AgentToolLoopOptions,
  ) => Promise<AgentToolLoopResult>;
  /** Optional budget overrides for the loop. */
  budget?: AgentToolLoopOptions["budget"];
}

/**
 * In-process Path A executor: runs standalone `AgentToolLoop`, restores the
 * leaf file snapshot, then stages a harness proposal so the orchestrator stays
 * the publisher. Token deltas flow through {@link StreamingDeltaHub}.
 */
export class AgentToolLoopExecutorAdapter implements NodeExecutorAdapter {
  readonly id = TOOL_LOOP_EXECUTOR_ID;
  readonly label = TOOL_LOOP_EXECUTOR_LABEL;

  constructor(private readonly options: AgentToolLoopExecutorOptions) {}

  describe() {
    return ExecutorCapabilitiesSchema.parse({
      modes: ["change", "debug"],
      roles: ["leaf"],
      structuredPlans: false,
      proposalExport: true,
      mediatedTools: true,
      cancellation: true,
      nativeResume: false,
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
      const cwd = resolveWorkspaceRoot(this.options.resolveWorkspaceRoot, task);
      if (!cwd) {
        return failed(
          `${this.label} needs a workspace root (open a project or set PROJECTOS_WORKSPACE_ROOT)`,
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

      const emitProviderDelta = (delta: ProviderStreamDelta): void => {
        const event = providerDeltaToStreamingEvent(task.runId, delta);
        if (event) this.options.streamingHub?.emit(task.runId, event);
      };

      const model = await this.options.createModel({
        task,
        signal: controller.signal,
        onDelta: emitProviderDelta,
      });

      const policy =
        this.options.resolvePolicy?.(task) ??
        ({
          ...writeCapabilityContext({
            mode: task.mode === "debug" ? "debug" : "change",
            allowedWritePaths: task.allowedWritePaths,
          }),
          allowedReadPaths: [...task.allowedReadPaths],
        } satisfies CapabilityContext);

      const onEvent = (event: AgentToolLoopEvent): void => {
        const message = toolLoopEventProgressMessage(event);
        if (message) {
          queue.push({
            type: "progress",
            taskId: task.taskId,
            message,
            timestamp: now(),
          });
        }
      };

      queue.push({
        type: "progress",
        taskId: task.taskId,
        message: `${this.label} running`,
        timestamp: now(),
      });

      // Stage in a temp workspace so atomic tool writes cannot change the
      // authorized file's inode — the harness remains the only publisher.
      const staging = prepareStagingWorkspace(cwd, task, before, path);
      let after = before;
      const runLoop = this.options.runLoop ?? runAgentToolLoop;
      try {
        const loopResult = await runLoop({
          workspaceRoot: staging.root,
          projectOSRoot: staging.projectOSRoot,
          projectId: task.projectId,
          runId: task.runId,
          userPrompt: buildLeafPrompt(task, path),
          model,
          policy,
          signal: controller.signal,
          ...(this.options.budget ? { budget: this.options.budget } : {}),
          onEvent,
        });

        if (controller.signal.aborted || loopResult.status === "aborted") {
          return cancelled();
        }
        if (loopResult.status === "failed") {
          return failed(loopResult.error || `${this.label} failed`);
        }
        if (loopResult.status === "budget_exhausted") {
          return failed(
            `${this.label} stopped: ${loopResult.stopReason || "budget_exhausted"}`,
          );
        }

        try {
          after = readFileSync(staging.targetPath, "utf8");
        } catch (error) {
          return failed(
            `Could not read '${path}' after ${this.label}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }

        if (loopResult.usage) {
          queue.push({
            type: "usage",
            taskId: task.taskId,
            usage: {
              inputTokens: loopResult.usage.inputTokens,
              outputTokens: loopResult.usage.outputTokens,
              durationMs: loopResult.durationMs,
            },
            timestamp: now(),
          });
        }
      } finally {
        staging.cleanup();
      }

      if (controller.signal.aborted) return cancelled();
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
  resolveFn: AgentToolLoopExecutorOptions["resolveWorkspaceRoot"] | undefined,
  task: ExecutorTask,
): string | undefined {
  const fromFn = resolveFn?.(task)?.trim();
  if (fromFn) return fromFn;
  const fromEnv = process.env.PROJECTOS_WORKSPACE_ROOT?.trim();
  if (fromEnv) return fromEnv;
  return undefined;
}

const MAX_STAGED_FILES = 64;

/**
 * Mirror authorized paths into a temp tree. The live workspace file identity
 * stays untouched while AgentToolLoop applies patches.
 */
function prepareStagingWorkspace(
  workspaceRoot: string,
  task: ExecutorTask,
  writeBefore: string,
  writePath: string,
): { root: string; projectOSRoot: string; targetPath: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "projectos-tool-loop-"));
  const projectOSRoot = join(root, ".projectos");
  mkdirSync(projectOSRoot, { recursive: true });

  let staged = 0;
  const stagePath = (rel: string, asFileContent?: string): void => {
    if (staged >= MAX_STAGED_FILES) return;
    const dest = resolve(root, rel);
    if (asFileContent !== undefined) {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, asFileContent, "utf8");
      staged += 1;
      return;
    }
    const src = isAbsolute(rel) ? rel : resolve(workspaceRoot, rel);
    let stats;
    try {
      stats = lstatSync(src);
    } catch {
      return;
    }
    if (stats.isFile()) {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      staged += 1;
      return;
    }
    if (!stats.isDirectory()) return;
    const stack = [src];
    while (stack.length > 0 && staged < MAX_STAGED_FILES) {
      const current = stack.pop()!;
      let entries;
      try {
        entries = readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (staged >= MAX_STAGED_FILES) break;
        const child = join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(child);
          continue;
        }
        if (!entry.isFile()) continue;
        const childRel = relative(workspaceRoot, child);
        if (!childRel || childRel.startsWith("..")) continue;
        const childDest = resolve(root, childRel);
        mkdirSync(dirname(childDest), { recursive: true });
        copyFileSync(child, childDest);
        staged += 1;
      }
    }
  };

  // Always seed the write target from the host snapshot (authoritative before).
  stagePath(writePath, writeBefore);
  for (const rel of task.allowedReadPaths) {
    if (rel === writePath) continue;
    stagePath(rel);
  }
  for (const rel of task.allowedWritePaths) {
    if (rel === writePath) continue;
    stagePath(rel);
  }

  return {
    root,
    projectOSRoot,
    targetPath: resolve(root, writePath),
    cleanup: () => {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {
        // Temp cleanup is best-effort.
      }
    },
  };
}

function buildLeafPrompt(task: ExecutorTask, path: string): string {
  const acceptance =
    task.acceptanceCriteria.length > 0
      ? `\nAcceptance criteria:\n${task.acceptanceCriteria
          .map((item) => `- ${item}`)
          .join("\n")}`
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

