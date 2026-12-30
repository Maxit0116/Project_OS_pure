import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExecutorTask } from "../../contracts/executor-adapter.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import type { AgentRunEvent } from "../../contracts/events.js";
import type { HarnessHost } from "../harness/executor-adapter.js";
import type {
  CodingRuntimeRunInput,
  CodingRuntimeSession,
  RuntimeProbeResult,
  RuntimeRunResult,
} from "../harness/runtime-adapters/types.js";
import { CodingApprovalRegistry } from "./coding-approval-registry.js";
import { CodingEngineExecutorAdapter } from "./coding-engine-executor.js";
import type { CodingAdapterCheckpoint } from "./coding-adapter-checkpoint.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function taskFor(path: string, runId = "run_1"): ExecutorTask {
  return {
    taskId: "task_1",
    runId,
    rootRunId: runId,
    projectId: "project_1",
    executorBindingId: "runtime:claude-code",
    scope: { kind: "leaf-file", nodeId: "n1", filePath: path },
    mode: "change",
    role: "leaf",
    objective: "Add a Ready marker",
    dependencyTaskIds: [],
    acceptanceCriteria: ["File contains Ready"],
    interfaceContractIds: [],
    interfaceContracts: [],
    contextBundleHash: "sha256:context",
    allowedReadPaths: [path],
    allowedWritePaths: [path],
  };
}

function hostFor(): HarnessHost & { staged: unknown } {
  const state: { staged: unknown } = { staged: undefined };
  return {
    async inspectNode() {
      throw new Error("unused");
    },
    async listChildren() {
      return { nodeIds: [], totalCount: 0 };
    },
    async readSource({ path }) {
      return { path, sha256: "sha256:before", content: "before\n" };
    },
    async consultNode() {
      throw new Error("unused");
    },
    async delegate() {
      return [];
    },
    async submitProposal(proposal) {
      state.staged = proposal;
      return { accepted: true };
    },
    async requestDecision() {
      return { decisionId: "d1" };
    },
    get staged() {
      return state.staged;
    },
  } as HarnessHost & { staged: unknown };
}

function mockCliSession(options: {
  absolutePath: string;
  after: string;
  sessionId?: string;
  emitApproval?: boolean;
  resumeCalls?: string[];
}): CodingRuntimeSession {
  const sessionId = options.sessionId ?? "sess_native_1";
  return {
    engineId: "claude-code",
    label: "Mock Claude Code",
    command: "claude",
    async probe(): Promise<RuntimeProbeResult> {
      return {
        id: "claude-code",
        available: true,
        command: "claude",
        version: "test",
      };
    },
    async run(input: CodingRuntimeRunInput): Promise<RuntimeRunResult> {
      const events: RuntimeRunResult["events"] = [];
      const emit = (event: RuntimeRunResult["events"][number]) => {
        events.push(event);
        input.onEvent?.(event);
      };
      emit({ type: "session_id", sessionId });
      emit({ type: "text_delta", text: "working" });
      emit({
        type: "tool_start",
        toolCallId: "t1",
        name: "edit_file",
      });
      if (options.emitApproval && input.onApprovalRequest) {
        emit({
          type: "approval_request",
          requestId: "appr_1",
          toolName: "edit_file",
          reason: "write",
        });
        const decision = await input.onApprovalRequest({
          requestId: "appr_1",
          toolName: "edit_file",
          reason: "write",
        });
        if (decision === "deny") {
          emit({ type: "error", message: "denied", fatal: true });
          emit({ type: "done", exitCode: 1, sessionId });
          return {
            ok: false,
            cancelled: false,
            timedOut: false,
            exitCode: 1,
            events,
            sessionId,
            errorMessage: "denied",
          };
        }
      }
      writeFileSync(options.absolutePath, options.after, "utf8");
      emit({
        type: "tool_result",
        toolCallId: "t1",
        name: "edit_file",
        output: "ok",
      });
      emit({
        type: "diff_preview",
        path: "note.txt",
        kind: "update",
        diff: "-before\n+after",
      });
      emit({ type: "done", result: "done", exitCode: 0, sessionId });
      return {
        ok: true,
        cancelled: false,
        timedOut: false,
        exitCode: 0,
        events,
        sessionId,
        resultText: "done",
      };
    },
    async resumeSession(sid, followUp, input) {
      options.resumeCalls?.push(`${sid}:${followUp}`);
      return this.run({
        ...(input as CodingRuntimeRunInput),
        prompt: followUp,
        sessionId: sid,
      });
    },
  };
}

describe("CodingEngineExecutorAdapter", () => {
  it("streams events, stages a mediated proposal, and persists session meta", async () => {
    const root = mkdtempSync(join(tmpdir(), "coding-exec-"));
    roots.push(root);
    const relative = "note.txt";
    const absolute = join(root, relative);
    writeFileSync(absolute, "before\n", "utf8");

    const checkpoints: CodingAdapterCheckpoint[] = [];
    const deltas: StreamingDeltaEvent[] = [];
    const runEvents: AgentRunEvent[] = [];
    const approvals = new CodingApprovalRegistry({ timeoutMs: 5_000 });
    const session = mockCliSession({
      absolutePath: absolute,
      after: "after\n",
      emitApproval: true,
    });

    const adapter = new CodingEngineExecutorAdapter({
      id: "claude-code",
      label: "Claude Code CLI",
      preference: "claude-code",
      resolveSession: () => session,
      resolveWorkspaceRoot: () => root,
      approvalRegistry: approvals,
      persistCodingCheckpoint: (_task, checkpoint) => {
        checkpoints.push(checkpoint);
      },
    });
    adapter.attachRunSinks({
      onStreamingDelta: (event) => deltas.push(event),
      onAgentRunEvent: (event) => runEvents.push(event),
    });

    const host = hostFor();
    const handle = await adapter.start(taskFor(relative), host);
    await vi.waitFor(() => {
      expect(approvals.has("run_1", "appr_1")).toBe(true);
    });
    expect(approvals.resolve("run_1", "appr_1", "allow")).toBe(true);
    const settled = await handle.result;
    expect(settled.outcome).toBe("completed");
    expect(readFileSync(absolute, "utf8")).toBe("before\n");
    expect(deltas.some((d) => d.type === "assistant_text_delta")).toBe(true);
    expect(runEvents.some((e) => e.type === "tool_policy_decision")).toBe(true);
    expect(runEvents.some((e) => e.type === "mcp_tool_call")).toBe(true);
    expect(checkpoints.at(-1)).toMatchObject({
      kind: "coding_engine",
      engineKind: "claude-code",
      sessionId: "sess_native_1",
    });
  });

  it("resumes via resumeSession when a prior sessionId is loaded", async () => {
    const root = mkdtempSync(join(tmpdir(), "coding-resume-"));
    roots.push(root);
    const relative = "note.txt";
    const absolute = join(root, relative);
    writeFileSync(absolute, "before\n", "utf8");
    const resumeCalls: string[] = [];
    const session = mockCliSession({
      absolutePath: absolute,
      after: "after\n",
      sessionId: "sess_resume",
      resumeCalls,
    });

    const adapter = new CodingEngineExecutorAdapter({
      id: "claude-code",
      label: "Claude Code CLI",
      preference: "claude-code",
      resolveSession: (_pref, engineKind) => {
        expect(engineKind).toBe("claude-code");
        return session;
      },
      resolveWorkspaceRoot: () => root,
      loadCodingCheckpoint: () => ({
        kind: "coding_engine",
        engineKind: "claude-code",
        sessionId: "sess_resume",
      }),
    });

    const host = hostFor();
    const handle = await adapter.start(taskFor(relative, "run_2"), host);
    const settled = await handle.result;
    expect(settled.outcome).toBe("completed");
    expect(resumeCalls[0]).toMatch(/^sess_resume:/);
  });
});
