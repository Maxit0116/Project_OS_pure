import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createMockSampleWorkspace,
  MockProjectOSApiClient,
} from "../client/mock-project-os-api-client.js";
import { createDefaultSettings } from "../contracts/settings.js";
import { isStreamingDeltaEvent } from "../contracts/run-state.js";
import { InMemorySecretStore } from "../persistence/secret-store.js";
import { ModelGateway } from "./model-gateway/gateway.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "./agent-tool-loop/types.js";
import { TOOL_LOOP_EXECUTOR_ID } from "./agent-orchestrator/tool-loop-executor.js";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

class ScriptedModel implements AgentToolLoopModel {
  constructor(private readonly responses: AgentModelTurnResponse[]) {}
  async completeTurn(
    _request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    const next = this.responses.shift();
    return next ?? { output: "done", finishReason: "stop" };
  }
}

async function setupToolLoopApi(options?: {
  createModel?: MockProjectOSApiClient["constructor"] extends never
    ? never
    : NonNullable<
        ConstructorParameters<typeof MockProjectOSApiClient>[0]
      >["toolLoopCreateModel"];
}) {
  const root = mkdtempSync(join(tmpdir(), "api-tool-loop-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"));
  mkdirSync(join(root, "app/checkout"), { recursive: true });
  const original = "export default function Checkout() { return null; }\n";
  const path = "app/checkout/page.tsx";
  writeFileSync(join(root, path), original);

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
  settings.modelProfiles = [
    {
      id: "model_1",
      name: "Default",
      provider: "ollama",
      model: "model_1",
      apiKeyRef: "",
    },
  ];
  workspace.settings = settings;

  const gateway = new ModelGateway({ secretStore: new InMemorySecretStore() });
  // Independent validator still uses gateway.complete after the tool-loop
  // stages a proposal. Coding turns themselves use the injected fake model.
  vi.spyOn(gateway, "complete").mockImplementation(async (profile, request) => ({
    requestId: "tool-loop-validator",
    projectId: workspace.project.projectId,
    provider: profile.provider,
    model: profile.model,
    latencyMs: 1,
    usage: { inputTokens: 1, outputTokens: 1 },
    output: JSON.stringify({
      path: "app/checkout/page.tsx",
      verdict: "valid",
      criteria: [
        {
          criterion: "Update the checkout page",
          status: "satisfied",
          explanation: "Done.",
        },
      ],
      scopeAssessment: {
        status: "compliant",
        explanation: "Only the selected file changed.",
      },
      summary: "Accepted.",
      rationale: "Matches the request.",
    }),
    ...(request.requestKind ? {} : {}),
  }));

  const defaultResponses: AgentModelTurnResponse[] = [
    {
      output: "edit",
      toolCalls: [
        {
          id: "t1",
          name: "edit_patch",
          arguments: {
            path,
            hunks: [
              {
                oldText: "return null;",
                newText: 'return "updated";',
              },
            ],
          },
        },
      ],
    },
    { output: "done", finishReason: "stop" },
  ];

  const api = new MockProjectOSApiClient({
    workspace,
    modelGateway: gateway,
    registerToolLoopExecutor: true,
    toolLoopCreateModel:
      options?.createModel ??
      (({ onDelta }) => {
        onDelta({ kind: "text", text: "live-" });
        onDelta({ kind: "reasoning", text: "think" });
        onDelta({ kind: "text", text: "token" });
        return new ScriptedModel([...defaultResponses]);
      }),
  });
  const project = await api.openSampleWorkspace();
  return { api, project, root, original, path };
}

describe("LocalApi tool-loop executor path", () => {
  it("lists tool-loop as a selectable runtime alongside other executors", async () => {
    const { api, project } = await setupToolLoopApi();
    const executors = await api.listExecutors(project.projectId);
    expect(executors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "runtime",
          executorId: TOOL_LOOP_EXECUTOR_ID,
          runtimeProfileId: TOOL_LOOP_EXECUTOR_ID,
          label: expect.stringMatching(/tool loop/i),
          devOnly: false,
        }),
      ]),
    );
  });

  it("runs tool-loop via LocalApi selection and forwards streaming deltas end-to-end", async () => {
    const { api, project, root, original, path } = await setupToolLoopApi();
    const selection = {
      kind: "runtime" as const,
      runtimeProfileId: TOOL_LOOP_EXECUTOR_ID,
    };

    const draft = await api.extractRequestIntent({
      projectId: project.projectId,
      nodeId: "feat_checkout",
      filePath: path,
      rawRequest: "Update the checkout page",
      executorSelection: selection,
    });
    await api.approveRequestIntent(project.projectId, draft.id, draft.revision);
    const refinement = await api.prepareIntentExecution(
      project.projectId,
      draft.id,
    );
    const run = await api.confirmExecution(refinement.id);
    expect(run.executor).toMatchObject({
      kind: "runtime",
      executorId: TOOL_LOOP_EXECUTOR_ID,
    });

    const streamEvents: unknown[] = [];
    const disposable = api.streamAgentRun(run.runId, (event) => {
      streamEvents.push(event);
    });

    const finished = await vi.waitFor(async () => {
      const current = await api.getAgentRun(run.runId);
      expect(["awaiting_review", "error", "cancelled", "complete"]).toContain(
        current.status,
      );
      if (current.status === "queued" || current.status === "running") {
        throw new Error(`still ${current.status}`);
      }
      return current;
    });
    disposable.dispose();

    if (finished.status !== "awaiting_review") {
      const events = await api.getAgentRunEvents(run.runId);
      throw new Error(
        `expected awaiting_review, got ${finished.status}: ${JSON.stringify(
          events.filter((e) => e.type === "step_failed" || e.type === "run_completed").slice(-5),
          null,
          2,
        )}`,
      );
    }

    expect(finished.executor).toMatchObject({
      kind: "runtime",
      executorId: TOOL_LOOP_EXECUTOR_ID,
    });

    const deltas = streamEvents.filter(isStreamingDeltaEvent);
    expect(deltas.map((d) => d.delta).join("")).toContain("live-");
    expect(deltas.map((d) => d.delta).join("")).toContain("token");
    expect(deltas.some((d) => d.type === "assistant_reasoning_delta")).toBe(
      true,
    );

    // Mediation restored the workspace file; proposal is staged for review.
    expect(readFileSync(join(root, path), "utf8")).toBe(original);
    const diff = await api.getDiff(run.runId);
    expect(diff.files).toEqual([
      expect.objectContaining({
        path,
        changeType: "modify",
        before: original,
        after: expect.stringContaining('"updated"'),
      }),
    ]);
  });

  it("cancels an in-flight tool-loop run through AbortSignal propagation", async () => {
    const hangModel: AgentToolLoopModel = {
      async completeTurn(request) {
        await new Promise<void>((_resolve, reject) => {
          const fail = () => reject(new Error("aborted"));
          if (request.signal?.aborted) {
            fail();
            return;
          }
          request.signal?.addEventListener("abort", fail, { once: true });
        });
        return { output: "never" };
      },
    };

    const { api, project, path } = await setupToolLoopApi({
      createModel: () => hangModel,
    });

    const draft = await api.extractRequestIntent({
      projectId: project.projectId,
      nodeId: "feat_checkout",
      filePath: path,
      rawRequest: "Update checkout",
      executorSelection: {
        kind: "runtime",
        runtimeProfileId: TOOL_LOOP_EXECUTOR_ID,
      },
    });
    await api.approveRequestIntent(project.projectId, draft.id, draft.revision);
    const refinement = await api.prepareIntentExecution(
      project.projectId,
      draft.id,
    );
    const run = await api.confirmExecution(refinement.id);

    // Subscribe starts the pending orchestrator run (hangs in model turn).
    const disposable = api.streamAgentRun(run.runId, () => undefined);
    await new Promise((r) => setTimeout(r, 30));
    await api.cancelAgentRun(run.runId);
    disposable.dispose();

    const finished = await vi.waitFor(async () => {
      const current = await api.getAgentRun(run.runId);
      expect(["cancelled", "error"]).toContain(current.status);
      return current;
    });
    expect(["cancelled", "error"]).toContain(finished.status);
  });
});
