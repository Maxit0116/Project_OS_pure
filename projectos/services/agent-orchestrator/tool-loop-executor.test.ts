import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ExecutorTaskSchema } from "../../contracts/executor-adapter.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import type { AgentRunEvent } from "../../contracts/events.js";
import type { HarnessHost } from "../harness/executor-adapter.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../agent-tool-loop/types.js";
import {
  AgentToolLoopExecutorAdapter,
  TOOL_LOOP_EXECUTOR_ID,
} from "./tool-loop-executor.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

class ScriptedModel implements AgentToolLoopModel {
  private index = 0;
  constructor(private readonly responses: AgentModelTurnResponse[]) {}
  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    if (request.signal?.aborted) throw new Error("aborted");
    const next = this.responses[this.index++];
    return next ?? { output: "done", finishReason: "stop" };
  }
}

function hostFor(path: string, content: string): HarnessHost & {
  getStaged: () => unknown;
} {
  let staged: unknown;
  return {
    inspectNode: async () => {
      throw new Error("unused");
    },
    listChildren: async () => ({ nodeIds: [], totalCount: 0 }),
    consultNode: async () => {
      throw new Error("unused");
    },
    delegate: async () => [],
    requestDecision: async () => ({ decisionId: "d1" }),
    readSource: async () => ({
      path,
      sha256: "sha256:test",
      content,
    }),
    submitProposal: async (proposal) => {
      staged = proposal;
      return { accepted: true };
    },
    getStaged: () => staged,
  };
}

describe("AgentToolLoopExecutorAdapter", () => {
  it("advertises nativeResume when durability is armed (default)", () => {
    const adapter = new AgentToolLoopExecutorAdapter({
      resolveWorkspaceRoot: () => "/tmp",
      resolveModel: async () => ({
        async completeTurn() {
          return { output: "done", finishReason: "stop" };
        },
      }),
    });
    expect(adapter.describe().nativeResume).toBe(true);

    const legacy = new AgentToolLoopExecutorAdapter({
      resolveWorkspaceRoot: () => "/tmp",
      resolveModel: async () => ({
        async completeTurn() {
          return { output: "done", finishReason: "stop" };
        },
      }),
      durability: { enabled: false },
    });
    expect(legacy.describe().nativeResume).toBe(false);
  });

  it("registers as tool-loop and stages a mediated proposal", async () => {
    const root = mkdtempSync(join(tmpdir(), "tool-loop-exec-"));
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    const path = "src/a.ts";
    const before = "export const n = 1;\n";
    writeFileSync(join(root, path), before);

    const deltas: StreamingDeltaEvent[] = [];
    const runEvents: AgentRunEvent[] = [];
    const adapter = new AgentToolLoopExecutorAdapter({
      // Keep unit path free of git-snapshot / watchdog side effects.
      durability: { enabled: false },
      resolveWorkspaceRoot: () => root,
      resolveModel: async ({ onDelta }) => {
        const model = new ScriptedModel([
          {
            output: "edit",
            toolCalls: [{
              id: "c1",
              name: "edit_patch",
              arguments: {
                path,
                hunks: [{ oldText: "n = 1", newText: "n = 2" }],
              },
            }],
          },
          { output: "done", finishReason: "stop" },
        ]);
        return {
          async completeTurn(request) {
            onDelta?.({ kind: "text", text: "ok" });
            return model.completeTurn(request);
          },
        };
      },
    });
    expect(adapter.id).toBe(TOOL_LOOP_EXECUTOR_ID);

    adapter.attachRunSinks({
      onStreamingDelta: (event) => deltas.push(event),
      onAgentRunEvent: (event) => runEvents.push(event),
    });

    const task = ExecutorTaskSchema.parse({
      taskId: "task_1",
      runId: "run_1",
      rootRunId: "run_1",
      projectId: "project_1",
      executorBindingId: "runtime:tool-loop",
      scope: { kind: "leaf-file", nodeId: "n1", filePath: path },
      mode: "change",
      role: "leaf",
      objective: "Bump n",
      dependencyTaskIds: [],
      acceptanceCriteria: ["n becomes 2"],
      interfaceContractIds: [],
      interfaceContracts: [],
      contextBundleHash: "hash",
      allowedReadPaths: [path],
      allowedWritePaths: [path],
    });

    const harness = hostFor(path, before);
    const handle = await adapter.start(task, harness);
    const result = await handle.result;
    expect(result.outcome).toBe("completed");
    // Mediated edit_patch must not mutate disk (inode / identity stay authorized).
    expect(readFileSync(join(root, path), "utf8")).toBe(before);
    expect(harness.getStaged()).toMatchObject({
      diff: {
        files: [expect.objectContaining({ path, before, after: "export const n = 2;\n" })],
      },
    });
    expect(deltas.length).toBeGreaterThanOrEqual(1);
    expect(deltas[0]).toMatchObject({
      type: "assistant_text_delta",
      delta: "ok",
      runId: "run_1",
    });
    expect(runEvents.some((event) => event.type === "step_started")).toBe(true);
  });

  it("cancels an in-flight model turn via AbortSignal", async () => {
    const root = mkdtempSync(join(tmpdir(), "tool-loop-cancel-unit-"));
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    const path = "src/a.ts";
    writeFileSync(join(root, path), "export const n = 1;\n");

    let aborted = false;
    let enteredTurn: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      enteredTurn = resolve;
    });
    const adapter = new AgentToolLoopExecutorAdapter({
      durability: { enabled: false },
      resolveWorkspaceRoot: () => root,
      resolveModel: async () => ({
        async completeTurn(request) {
          enteredTurn?.();
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 30_000);
            const onAbort = () => {
              aborted = true;
              clearTimeout(timer);
              reject(new Error("aborted"));
            };
            if (request.signal?.aborted) {
              onAbort();
              return;
            }
            request.signal?.addEventListener("abort", onAbort, { once: true });
          });
          return { output: "never" };
        },
      }),
    });

    const task = ExecutorTaskSchema.parse({
      taskId: "task_1",
      runId: "run_1",
      rootRunId: "run_1",
      projectId: "project_1",
      executorBindingId: "runtime:tool-loop",
      scope: { kind: "leaf-file", nodeId: "n1", filePath: path },
      mode: "change",
      role: "leaf",
      objective: "Bump n",
      dependencyTaskIds: [],
      acceptanceCriteria: [],
      interfaceContractIds: [],
      interfaceContracts: [],
      contextBundleHash: "hash",
      allowedReadPaths: [path],
      allowedWritePaths: [path],
    });

    const handle = await adapter.start(task, hostFor(path, "export const n = 1;\n"));
    await entered;
    await handle.cancel("stop");
    const result = await handle.result;
    expect(result.outcome).toBe("cancelled");
    expect(aborted).toBe(true);
  });

  it("arms checkpoint journal on live durability path", async () => {
    const root = mkdtempSync(join(tmpdir(), "tool-loop-durability-"));
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    const path = "src/a.ts";
    const before = "export const n = 1;\n";
    writeFileSync(join(root, path), before);

    const progress: string[] = [];
    const adapter = new AgentToolLoopExecutorAdapter({
      resolveWorkspaceRoot: () => root,
      durability: {
        checkpoint: { enabled: true, resume: true },
        stuckLoop: false,
        subprocessWatchdog: false,
        commandSandbox: false,
        gitSnapshot: false,
      },
      resolveModel: async () =>
        new ScriptedModel([
          {
            output: "edit",
            toolCalls: [{
              id: "c1",
              name: "edit_patch",
              arguments: {
                path,
                hunks: [{ oldText: "n = 1", newText: "n = 2" }],
              },
            }],
          },
          { output: "done", finishReason: "stop" },
        ]),
    });

    const task = ExecutorTaskSchema.parse({
      taskId: "task_dur",
      runId: "run_dur",
      rootRunId: "run_dur",
      projectId: "project_1",
      executorBindingId: "runtime:tool-loop",
      scope: { kind: "leaf-file", nodeId: "n1", filePath: path },
      mode: "change",
      role: "leaf",
      objective: "Bump n",
      dependencyTaskIds: [],
      acceptanceCriteria: ["n becomes 2"],
      interfaceContractIds: [],
      interfaceContracts: [],
      contextBundleHash: "hash",
      allowedReadPaths: [path],
      allowedWritePaths: [path],
    });

    const handle = await adapter.start(task, hostFor(path, before));
    for await (const event of handle.events) {
      if (event.type === "progress") progress.push(event.message);
    }
    const result = await handle.result;
    expect(result.outcome).toBe("completed");
    expect(progress.some((message) => message.includes("checkpoint"))).toBe(
      true,
    );
    expect(
      readFileSync(
        join(root, ".projectos", "runs", "run_dur", "latest-snapshot.json"),
        "utf8",
      ),
    ).toMatch(/lastVerifiedStep/);
  });
});
