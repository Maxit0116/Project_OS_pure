import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMockSampleWorkspace, MockProjectOSApiClient } from "../client/mock-project-os-api-client.js";
import { createDefaultSettings } from "../contracts/settings.js";
import { isStreamingDeltaEvent } from "../contracts/run-state.js";
import { InMemorySecretStore } from "../persistence/secret-store.js";
import { ModelGateway } from "./model-gateway/gateway.js";
import { createExecutorRegistry } from "./harness/default-executors.js";
import { AgentToolLoopAdapter } from "./harness/runtime-adapters/agent-tool-loop-adapter.js";
import type {
  CodingRuntimeRunInput,
  CodingRuntimeSession,
  RuntimeProbeResult,
  RuntimeRunResult,
} from "./harness/runtime-adapters/types.js";
import {
  CODING_ENGINE_AUTO_ID,
  codingCheckpointId,
} from "./agent-orchestrator/coding-adapter-checkpoint.js";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function mockNativeSession(options: {
  engineId: "claude-code" | "acp";
  label: string;
  command: string;
  absolutePath: string;
  after: string;
  sessionId?: string;
  emitApproval?: boolean;
  resumeCalls?: string[];
}): CodingRuntimeSession {
  const sessionId = options.sessionId ?? `sess_${options.engineId}_1`;
  return {
    engineId: options.engineId,
    label: options.label,
    command: options.command,
    async probe(): Promise<RuntimeProbeResult> {
      return {
        id: options.engineId,
        available: true,
        command: options.command,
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
      emit({ type: "text_delta", text: `${options.engineId} working` });
      if (options.emitApproval && input.onApprovalRequest) {
        emit({
          type: "approval_request",
          requestId: "appr_coding_1",
          toolName: "edit_file",
          reason: "write selected file",
        });
        const decision = await input.onApprovalRequest({
          requestId: "appr_coding_1",
          toolName: "edit_file",
          reason: "write selected file",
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

async function createWorkspaceFixture(root: string) {
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "app/checkout"), { recursive: true });
  const original = "export default function Checkout() {\n  return null;\n}\n";
  const after =
    "export default function Checkout() {\n  return <h1>Ready</h1>;\n}\n";
  const absolute = join(root, "app/checkout/page.tsx");
  writeFileSync(absolute, original);

  const workspace = createMockSampleWorkspace();
  workspace.workspaceRoot = root;
  workspace.projectOSRoot = join(root, ".projectos");
  const settings = createDefaultSettings(workspace.project.projectId);
  settings.presentationMode = false;
  settings.execution = {
    ...settings.execution,
    mode: "model",
    defaultModelProfileId: "model_1",
  };
  settings.modelProfiles = [{
    id: "model_1",
    name: "Default",
    provider: "ollama",
    model: "model_1",
    apiKeyRef: "",
  }];
  workspace.settings = settings;

  const gateway = new ModelGateway({ secretStore: new InMemorySecretStore() });
  vi.spyOn(gateway, "complete").mockImplementation(async (profile) => ({
    requestId: "validator-test",
    projectId: workspace.project.projectId,
    provider: profile.provider,
    model: profile.model,
    latencyMs: 1,
    usage: { inputTokens: 1, outputTokens: 1 },
    output: JSON.stringify({
      path: "app/checkout/page.tsx",
      verdict: "valid",
      criteria: [{
        criterion: "Show Ready heading",
        status: "satisfied",
        explanation: "Done.",
      }],
      scopeAssessment: {
        status: "compliant",
        explanation: "Only the selected file changed.",
      },
      summary: "Accepted.",
      rationale: "Matches the request.",
    }),
  }));

  return { workspace, gateway, original, after, absolute };
}

describe("V8-3 Path C Dual-Engine LocalApi", () => {
  it("probes runtimes and recommends builtin when no CLI is installed", async () => {
    const root = mkdtempSync(join(tmpdir(), "coding-api-probe-"));
    roots.push(root);
    const { workspace, gateway } = await createWorkspaceFixture(root);
    const api = new MockProjectOSApiClient({
      workspace,
      modelGateway: gateway,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
      enableCodingEngines: true,
      codingEngineSelector: { which: () => undefined },
    });
    const project = await api.openSampleWorkspace();

    const probe = await api.probeAvailableRuntimes(project.projectId);
    expect(probe.runtimes["claude-code"]?.available).toBe(false);
    expect(probe.runtimes.codex?.available).toBe(false);
    expect(probe.runtimes.acp?.available).toBe(false);
    expect(probe.runtimes["grok-build"]?.available).toBe(false);
    expect(probe.runtimes["builtin-tool-loop"]?.available).toBe(true);
    expect(probe.recommendedDefault).toBe("builtin-tool-loop");

    const listed = await api.listExecutors(project.projectId);
    expect(listed.map((item) => item.executorId).sort()).toEqual([
      "auto",
      "builtin-tool-loop",
    ]);
  });

  it("runs mock claude-code with streaming, approval callback, and sessionId checkpoint", async () => {
    const root = mkdtempSync(join(tmpdir(), "coding-api-native-"));
    roots.push(root);
    const { workspace, gateway, original, after, absolute } =
      await createWorkspaceFixture(root);
    const resumeCalls: string[] = [];
    const session = mockNativeSession({
      engineId: "claude-code",
      label: "Mock Claude Code",
      command: "claude",
      absolutePath: absolute,
      after,
      emitApproval: true,
      resumeCalls,
      sessionId: "sess_claude_live",
    });

    const api = new MockProjectOSApiClient({
      workspace,
      modelGateway: gateway,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
      enableCodingEngines: true,
      codingEngineSessions: [session],
      codingApprovalTimeoutMs: 15_000,
    });
    const project = await api.openSampleWorkspace();

    const draft = await api.extractRequestIntent({
      projectId: project.projectId,
      nodeId: "feat_checkout",
      filePath: "app/checkout/page.tsx",
      rawRequest: "Show Ready heading",
      executorSelection: {
        kind: "runtime",
        runtimeProfileId: "claude-code",
      },
    });
    await api.approveRequestIntent(project.projectId, draft.id, draft.revision, []);
    const refinement = await api.prepareIntentExecution(project.projectId, draft.id);
    const run = await api.confirmExecution(refinement.id);

    const streamed: unknown[] = [];
    const subscription = api.streamAgentRun(run.runId, (event) => {
      streamed.push(event);
    });

    // Keep resolving until the coding engine parks on approval_request.
    const approvalLoop = (async () => {
      for (let i = 0; i < 200; i += 1) {
        const result = await api.resolveCodingApproval(project.projectId, {
          runId: run.runId,
          approvalId: "appr_coding_1",
          decision: "allow",
        });
        if (result.resolved) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    })();

    const finished = await vi.waitFor(async () => {
      const current = await api.getAgentRun(run.runId);
      expect(current.status).toBe("awaiting_review");
      return current;
    });
    await approvalLoop;

    expect(finished.executor).toMatchObject({
      kind: "runtime",
      executorId: "claude-code",
    });
    expect(readFileSync(absolute, "utf8")).toBe(original);
    const diff = await api.getDiff(run.runId);
    expect(diff.files[0]?.after).toBe(after);

    const checkpoint = await api.getRunCheckpoint(
      project.projectId,
      codingCheckpointId(run.runId),
    );
    expect(checkpoint?.adapterCheckpoint).toMatchObject({
      kind: "coding_engine",
      engineKind: "claude-code",
      sessionId: "sess_claude_live",
    });
    expect(
      streamed.some(
        (event) =>
          isStreamingDeltaEvent(event) && event.type === "assistant_text_delta",
      ),
    ).toBe(true);
    subscription.dispose();

    // Native resume continuity on the same CodingRuntimeSession instance.
    await session.resumeSession("sess_claude_live", "follow-up", {
      worktree: { cwd: root },
    });
    expect(resumeCalls.some((entry) => entry.startsWith("sess_claude_live:"))).toBe(
      true,
    );
  });

  it("auto falls back to builtin-tool-loop when native CLI binaries are absent", async () => {
    const root = mkdtempSync(join(tmpdir(), "coding-api-auto-"));
    roots.push(root);
    const { workspace, gateway, original, after, absolute } =
      await createWorkspaceFixture(root);

    const builtin = new AgentToolLoopAdapter({
      runner: async (input) => {
        writeFileSync(absolute, after, "utf8");
        input.onEvent?.({ type: "text_delta", text: "builtin golden" });
        input.onEvent?.({
          type: "tool_result",
          toolCallId: "t1",
          name: "edit_file",
          output: "ok",
        });
        return {
          ok: true,
          resultText: "builtin done",
          sessionId: input.sessionId ?? "sess_builtin",
        };
      },
    });

    const api = new MockProjectOSApiClient({
      workspace,
      modelGateway: gateway,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
      enableCodingEngines: true,
      codingEngineSelector: { which: () => undefined },
      codingEngineSessions: [builtin],
      codingApprovalTimeoutMs: 5_000,
    });
    const project = await api.openSampleWorkspace();

    const probe = await api.probeAvailableRuntimes(project.projectId);
    expect(probe.recommendedDefault).toBe("builtin-tool-loop");

    const draft = await api.extractRequestIntent({
      projectId: project.projectId,
      nodeId: "feat_checkout",
      filePath: "app/checkout/page.tsx",
      rawRequest: "Show Ready heading",
      executorSelection: {
        kind: "runtime",
        runtimeProfileId: CODING_ENGINE_AUTO_ID,
      },
    });
    await api.approveRequestIntent(project.projectId, draft.id, draft.revision, []);
    const refinement = await api.prepareIntentExecution(project.projectId, draft.id);
    const run = await api.confirmExecution(refinement.id);
    expect(run.executor).toMatchObject({
      kind: "runtime",
      executorId: CODING_ENGINE_AUTO_ID,
    });

    const finished = await vi.waitFor(async () => {
      const current = await api.getAgentRun(run.runId);
      expect(current.status).toBe("awaiting_review");
      return current;
    });
    expect(finished.status).toBe("awaiting_review");
    expect(readFileSync(absolute, "utf8")).toBe(original);
    const diff = await api.getDiff(run.runId);
    expect(diff.files[0]?.after).toBe(after);

    const checkpoint = await api.getRunCheckpoint(
      project.projectId,
      codingCheckpointId(run.runId),
    );
    expect(checkpoint?.adapterCheckpoint).toMatchObject({
      kind: "coding_engine",
      engineKind: "builtin-tool-loop",
    });
  });

  it("resolveCodingApproval returns resolved:false for unknown ids", async () => {
    const root = mkdtempSync(join(tmpdir(), "coding-api-approve-"));
    roots.push(root);
    const { workspace, gateway } = await createWorkspaceFixture(root);
    const api = new MockProjectOSApiClient({
      workspace,
      modelGateway: gateway,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
      enableCodingEngines: true,
      codingEngineSelector: { which: () => undefined },
    });
    const project = await api.openSampleWorkspace();
    const result = await api.resolveCodingApproval(project.projectId, {
      runId: "run_missing",
      approvalId: "appr_missing",
      decision: "deny",
    });
    expect(result).toEqual({ resolved: false });
  });
});
