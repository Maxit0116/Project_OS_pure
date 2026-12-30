import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { ExecutorTask } from "../../contracts/executor-adapter.js";
import { ExecutorTaskSchema } from "../../contracts/executor-adapter.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../agent-tool-loop/types.js";
import type { HarnessHost } from "../harness/executor-adapter.js";
import {
  AgentToolLoopExecutorAdapter,
  TOOL_LOOP_EXECUTOR_ID,
} from "./tool-loop-executor.js";
import { StreamingDeltaHub } from "./tool-loop-streaming.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "tool-loop-exec-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

class ScriptedModel implements AgentToolLoopModel {
  readonly requests: AgentModelTurnRequest[] = [];
  constructor(private readonly responses: AgentModelTurnResponse[]) {}
  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    const next = this.responses.shift();
    return next ?? { output: "done", finishReason: "stop" };
  }
}

function leafTask(root: string, path = "src/page.ts"): ExecutorTask {
  return ExecutorTaskSchema.parse({
    taskId: "task_1",
    runId: "run_tool_loop",
    rootRunId: "run_tool_loop",
    projectId: "project_1",
    executorBindingId: `runtime:${TOOL_LOOP_EXECUTOR_ID}`,
    scope: { kind: "leaf-file", nodeId: "n1", filePath: path },
    mode: "change",
    role: "leaf",
    objective: "Fix the heading text",
    dependencyTaskIds: [],
    acceptanceCriteria: ["Heading updated"],
    interfaceContractIds: [],
    interfaceContracts: [],
    contextBundleHash: "sha256:bundle",
    allowedReadPaths: ["src"],
    allowedWritePaths: [path],
  });
}

function hostFor(path: string, before: string): HarnessHost & {
  proposals: unknown[];
} {
  const proposals: unknown[] = [];
  return {
    proposals,
    async inspectNode() {
      throw new Error("unused");
    },
    async listChildren() {
      throw new Error("unused");
    },
    async readSource() {
      return { path, sha256: "sha256:before", content: before };
    },
    async consultNode() {
      throw new Error("unused");
    },
    async delegate() {
      throw new Error("unused");
    },
    async submitProposal(proposal) {
      proposals.push(proposal);
      return { accepted: true };
    },
    async requestDecision() {
      throw new Error("unused");
    },
  };
}

describe("AgentToolLoopExecutorAdapter", () => {
  it("runs a deterministic model, restores disk, and stages a proposal", async () => {
    const root = tempRoot();
    const path = "src/page.ts";
    const before = 'export const title = "old";\n';
    writeFileSync(join(root, path), before, "utf8");

    const model = new ScriptedModel([
      {
        output: "patch",
        toolCalls: [
          {
            id: "t1",
            name: "edit_patch",
            arguments: {
              path,
              hunks: [
                {
                  oldText: 'export const title = "old";',
                  newText: 'export const title = "new";',
                },
              ],
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const deltas: StreamingDeltaEvent[] = [];
    const hub = new StreamingDeltaHub();
    hub.setSink((_runId, event) => {
      deltas.push(event);
    });

    const adapter = new AgentToolLoopExecutorAdapter({
      streamingHub: hub,
      resolveWorkspaceRoot: () => root,
      createModel: ({ onDelta }) => {
        onDelta({ kind: "text", text: "streaming " });
        onDelta({ kind: "text", text: "chunk" });
        return model;
      },
      budget: { maxTurns: 4 },
    });

    const task = leafTask(root, path);
    const host = hostFor(path, before);
    const handle = await adapter.start(task, host);
    const result = await handle.result;

    expect(result.outcome).toBe("completed");
    expect(host.proposals).toHaveLength(1);
    expect(host.proposals[0]).toMatchObject({
      diff: {
        files: [
          {
            path,
            changeType: "modify",
            before,
            after: 'export const title = "new";\n',
          },
        ],
      },
    });
    // Live workspace file identity/content stay untouched (staging mediation).
    expect(readFileSync(join(root, path), "utf8")).toBe(before);
    expect(deltas.map((d) => d.delta).join("")).toBe("streaming chunk");
    expect(deltas.every((d) => d.type === "assistant_text_delta")).toBe(true);
  });

  it("propagates AbortSignal cancellation without staging a proposal", async () => {
    const root = tempRoot();
    const path = "src/page.ts";
    const before = "const x = 1;\n";
    writeFileSync(join(root, path), before, "utf8");

    const model: AgentToolLoopModel = {
      async completeTurn(request) {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(new Error("aborted"));
          if (request.signal?.aborted) {
            onAbort();
            return;
          }
          request.signal?.addEventListener("abort", onAbort, { once: true });
        });
        return { output: "never" };
      },
    };

    const adapter = new AgentToolLoopExecutorAdapter({
      resolveWorkspaceRoot: () => root,
      createModel: () => model,
    });
    const host = hostFor(path, before);
    const handle = await adapter.start(leafTask(root, path), host);
    const pending = handle.result;
    await handle.cancel("user stop");
    const result = await pending;
    expect(result.outcome).toBe("cancelled");
    expect(host.proposals).toHaveLength(0);
    expect(readFileSync(join(root, path), "utf8")).toBe(before);
  });

  it("fails closed when the loop does not change the selected file", async () => {
    const root = tempRoot();
    const path = "src/page.ts";
    writeFileSync(join(root, path), "unchanged\n", "utf8");
    const adapter = new AgentToolLoopExecutorAdapter({
      resolveWorkspaceRoot: () => root,
      createModel: () =>
        new ScriptedModel([{ output: "nothing to do", finishReason: "stop" }]),
    });
    const host = hostFor(path, "unchanged\n");
    const handle = await adapter.start(leafTask(root, path), host);
    const result = await handle.result;
    expect(result.outcome).toBe("failed");
    if (result.outcome !== "failed") {
      throw new Error(`expected failed, got ${result.outcome}`);
    }
    expect(result.reason).toMatch(/without changing/i);
    expect(host.proposals).toHaveLength(0);
  });
});
