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
import { TOOL_LOOP_EXECUTOR_ID } from "./agent-orchestrator/streaming-delta.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "./agent-tool-loop/types.js";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

class ScriptedToolLoopModel implements AgentToolLoopModel {
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];
  readonly onDeltaHooks: Array<((text: string) => void) | undefined> = [];

  constructor(
    private readonly responses: AgentModelTurnResponse[],
    private readonly streamText?: string,
  ) {}

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    if (request.signal?.aborted) {
      throw new Error("aborted");
    }
    if (this.streamText) {
      // Simulate provider onDelta chunks for the streaming IPC bridge.
      const onDelta = (this as { _onDelta?: (d: { kind: string; text: string }) => void })
        ._onDelta;
      for (const chunk of this.streamText.match(/.{1,4}/g) ?? []) {
        onDelta?.({ kind: "text", text: chunk });
      }
    }
    const next = this.responses[this.index];
    this.index += 1;
    if (!next) return { output: "done", finishReason: "stop" };
    return next;
  }
}

describe("AG-02 tool-loop LocalApi / streaming IPC", () => {
  async function setup(options: {
    streamText?: string;
    responses?: AgentModelTurnResponse[];
  } = {}) {
    const root = mkdtempSync(join(tmpdir(), "tool-loop-api-"));
    roots.push(root);
    mkdirSync(join(root, ".projectos"));
    mkdirSync(join(root, "app/checkout"), { recursive: true });
    const original = "export default function Checkout() {\n  return null;\n}\n";
    writeFileSync(join(root, "app/checkout/page.tsx"), original);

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
    // Tool-loop is not a dev stand-in: the orchestrator validates its proposal
    // with the configured model (same path as SH-3 non-dev runtimes).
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

    const after =
      "export default function Checkout() {\n  return <h1>Ready</h1>;\n}\n";
    const scripted = new ScriptedToolLoopModel(
      options.responses ?? [
        {
          output: "patch",
          toolCalls: [{
            id: "t1",
            name: "edit_patch",
            arguments: {
              path: "app/checkout/page.tsx",
              hunks: [{
                oldText: "  return null;",
                newText: "  return <h1>Ready</h1>;",
              }],
            },
          }],
        },
        { output: "done", finishReason: "stop" },
      ],
      options.streamText,
    );

    const api = new MockProjectOSApiClient({
      workspace,
      modelGateway: gateway,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
      enableToolLoop: true,
      toolLoopResolveModel: async ({ onDelta }) => {
        if (onDelta) {
          (scripted as { _onDelta?: typeof onDelta })._onDelta = onDelta;
        }
        return scripted;
      },
    });
    const project = await api.openSampleWorkspace();
    return { api, project, root, original, after, scripted, gateway };
  }

  const selection = {
    kind: "runtime" as const,
    runtimeProfileId: TOOL_LOOP_EXECUTOR_ID,
  };

  it("lists tool-loop as a selectable runtime when enableToolLoop is set", async () => {
    const { api, project } = await setup();
    const listed = await api.listExecutors(project.projectId);
    expect(listed).toEqual([
      expect.objectContaining({
        kind: "runtime",
        executorId: TOOL_LOOP_EXECUTOR_ID,
        runtimeProfileId: TOOL_LOOP_EXECUTOR_ID,
        label: expect.stringMatching(/tool loop/i),
        devOnly: false,
      }),
    ]);
  });

  it("runs tool-loop intent → proposal with a deterministic fake model", async () => {
    const { api, project, root, original, after, scripted } = await setup();
    const draft = await api.extractRequestIntent({
      projectId: project.projectId,
      nodeId: "feat_checkout",
      filePath: "app/checkout/page.tsx",
      rawRequest: "Show Ready heading",
      executorSelection: selection,
    });
    expect(draft.executorSelection).toEqual(selection);
    expect(draft.assumptions[0]).toMatch(/AgentToolLoop/i);
    expect(draft.validatorSnapshot).toMatchObject({ kind: "model" });

    await api.approveRequestIntent(project.projectId, draft.id, draft.revision, []);
    const refinement = await api.prepareIntentExecution(project.projectId, draft.id);
    const run = await api.confirmExecution(refinement.id);
    expect(run.executor).toMatchObject({
      kind: "runtime",
      executorId: TOOL_LOOP_EXECUTOR_ID,
    });

    const finished = await vi.waitFor(async () => {
      const current = await api.getAgentRun(run.runId);
      expect(current.status).toBe("awaiting_review");
      return current;
    });
    expect(finished.executor).toMatchObject({
      kind: "runtime",
      executorId: TOOL_LOOP_EXECUTOR_ID,
    });
    expect(scripted.requests.length).toBeGreaterThanOrEqual(1);
    // Mediation: disk restored; proposal holds the after content.
    expect(readFileSync(join(root, "app/checkout/page.tsx"), "utf8")).toBe(original);
    const diff = await api.getDiff(run.runId);
    expect(diff.files).toEqual([
      expect.objectContaining({
        path: "app/checkout/page.tsx",
        changeType: "modify",
        before: original,
        after,
      }),
    ]);
  });

  it("forwards live streaming deltas through streamAgentRun during a tool-loop run", async () => {
    let releaseTurn: (() => void) | undefined;
    const turnGate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const after =
      "export default function Checkout() {\n  return <h1>Ready</h1>;\n}\n";
    let turnCount = 0;
    const gatedModel: AgentToolLoopModel = {
      async completeTurn(request) {
        const onDelta = (gatedModel as {
          _onDelta?: (d: { kind: string; text: string }) => void;
        })._onDelta;
        await turnGate;
        if (request.signal?.aborted) throw new Error("aborted");
        turnCount += 1;
        if (turnCount === 1) {
          for (const chunk of ["Hel", "lo"]) {
            onDelta?.({ kind: "text", text: chunk });
          }
          return {
            output: "patch",
            toolCalls: [{
              id: "t1",
              name: "edit_patch",
              arguments: {
                path: "app/checkout/page.tsx",
                hunks: [{
                  oldText: "  return null;",
                  newText: "  return <h1>Ready</h1>;",
                }],
              },
            }],
          };
        }
        return { output: "done", finishReason: "stop" };
      },
    };

    const root = mkdtempSync(join(tmpdir(), "tool-loop-stream-"));
    roots.push(root);
    mkdirSync(join(root, ".projectos"));
    mkdirSync(join(root, "app/checkout"), { recursive: true });
    writeFileSync(
      join(root, "app/checkout/page.tsx"),
      "export default function Checkout() {\n  return null;\n}\n",
    );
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
    const validationResponse = async (profile: {
      provider: string;
      model: string;
    }) => ({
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
    });
    // Live stream subscribers cause completeOnce to use completeStream.
    vi.spyOn(gateway, "complete").mockImplementation(validationResponse);
    vi.spyOn(gateway, "completeStream").mockImplementation(validationResponse);

    const api = new MockProjectOSApiClient({
      workspace,
      modelGateway: gateway,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
      enableToolLoop: true,
      toolLoopResolveModel: async ({ onDelta }) => {
        if (onDelta) {
          (gatedModel as { _onDelta?: typeof onDelta })._onDelta = onDelta;
        }
        return gatedModel;
      },
    });
    const project = await api.openSampleWorkspace();
    const draft = await api.extractRequestIntent({
      projectId: project.projectId,
      nodeId: "feat_checkout",
      filePath: "app/checkout/page.tsx",
      rawRequest: "Show Ready heading",
      executorSelection: selection,
    });
    await api.approveRequestIntent(project.projectId, draft.id, draft.revision, []);
    const refinement = await api.prepareIntentExecution(project.projectId, draft.id);
    const run = await api.confirmExecution(refinement.id);

    const streamed: string[] = [];
    const disposable = api.streamAgentRun(run.runId, (event) => {
      if (isStreamingDeltaEvent(event)) streamed.push(event.delta);
    });

    releaseTurn?.();
    await vi.waitFor(async () => {
      const current = await api.getAgentRun(run.runId);
      expect(current.status).toBe("awaiting_review");
      return current;
    });
    disposable.dispose();

    expect(streamed.join("")).toBe("Hello");
    const diff = await api.getDiff(run.runId);
    expect(diff.files[0]?.after).toBe(after);
  });

  it("propagates AbortSignal cancellation to the tool-loop model turn", async () => {
    let sawAbort = false;
    let enteredTurn: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      enteredTurn = resolve;
    });
    const blocking: AgentToolLoopModel = {
      async completeTurn(request) {
        enteredTurn?.();
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 30_000);
          const onAbort = () => {
            sawAbort = true;
            clearTimeout(timer);
            reject(new Error("aborted"));
          };
          if (request.signal?.aborted) {
            onAbort();
            return;
          }
          request.signal?.addEventListener("abort", onAbort, { once: true });
        });
        return { output: "never", finishReason: "stop" };
      },
    };

    const root = mkdtempSync(join(tmpdir(), "tool-loop-cancel-"));
    roots.push(root);
    mkdirSync(join(root, ".projectos"));
    mkdirSync(join(root, "app/checkout"), { recursive: true });
    writeFileSync(
      join(root, "app/checkout/page.tsx"),
      "export default function Checkout() { return null; }\n",
    );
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
      output: "{}",
    }));

    const api = new MockProjectOSApiClient({
      workspace,
      modelGateway: gateway,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
      enableToolLoop: true,
      toolLoopResolveModel: async () => blocking,
    });
    const project = await api.openSampleWorkspace();
    const draft = await api.extractRequestIntent({
      projectId: project.projectId,
      nodeId: "feat_checkout",
      filePath: "app/checkout/page.tsx",
      rawRequest: "Change checkout",
      executorSelection: selection,
    });
    await api.approveRequestIntent(project.projectId, draft.id, draft.revision, []);
    const refinement = await api.prepareIntentExecution(project.projectId, draft.id);
    const run = await api.confirmExecution(refinement.id);

    await entered;
    await api.cancelAgentRun(run.runId);

    const finished = await vi.waitFor(async () => {
      const current = await api.getAgentRun(run.runId);
      expect(["cancelled", "error"]).toContain(current.status);
      return current;
    });
    expect(["cancelled", "error"]).toContain(finished.status);
    expect(sawAbort).toBe(true);
  });

  it("keeps tool-loop off by default so existing executor lists stay empty", async () => {
    const root = mkdtempSync(join(tmpdir(), "tool-loop-off-"));
    roots.push(root);
    mkdirSync(join(root, ".projectos"));
    const workspace = createMockSampleWorkspace();
    workspace.workspaceRoot = root;
    workspace.projectOSRoot = join(root, ".projectos");
    const settings = createDefaultSettings(workspace.project.projectId);
    settings.presentationMode = false;
    settings.execution = { ...settings.execution, mode: "model" };
    workspace.settings = settings;
    const api = new MockProjectOSApiClient({
      workspace,
      executors: createExecutorRegistry({
        scripted: false,
        runtime: { which: () => undefined },
      }),
    });
    const project = await api.openSampleWorkspace();
    expect(await api.listExecutors(project.projectId)).toEqual([]);
  });
});
