import { describe, expect, it, vi } from "vitest";

import type { DebugSession } from "../../contracts/debug-session.js";
import type { AgentContextBundle } from "../../contracts/local-context.js";
import type { ModelProfile } from "../../contracts/settings.js";
import { DebugHypothesisService } from "../debug-hypothesis-service.js";
import type { ModelGateway } from "../model-gateway/index.js";
import { PlanService } from "../plan-service.js";
import { sanitizeDiagramProposals } from "./agent-diagram-tool.js";

const profile = {
  id: "model_1",
  name: "m",
  provider: "custom",
  apiFormat: "openai_chat",
  model: "m",
  baseUrl: "http://127.0.0.1:9",
  apiKeyRef: "ref",
} as ModelProfile;

const localContext = {
  version: "0.1.0",
  kind: "global",
  projectId: "proj_1",
  topLevelNodes: [],
  bundleHash: "sha256:test",
} as unknown as AgentContextBundle;

const goodProposal = {
  title: "Sync pipeline",
  prompt: "Draw how events flow from the queue to the store",
  visualType: "data-flow",
  kind: "plan",
  reason: "The change spans three modules",
};

function planOutput(extra: Record<string, unknown>, questions: unknown[] = []): string {
  return JSON.stringify({
    objective: "Add dedupe",
    steps: [{ id: "s1", description: "Add a key", affectedFiles: ["a.ts"], acceptanceCriteria: ["dedupes"] }],
    todos: [],
    ambiguities: [],
    clarifyingQuestions: questions,
    rationale: "Because",
    ...extra,
  });
}

function planService(output: string) {
  const complete = vi.fn(async (_profile: unknown, _request: { systemPrompt: string }) => ({
    requestId: "r",
    provider: "p",
    model: "m",
    latencyMs: 1,
    finishReason: "stop",
    usage: { inputTokens: 1, outputTokens: 10 },
    output,
  }));
  return { complete, service: new PlanService({ complete } as unknown as ModelGateway) };
}

const planInput = {
  projectId: "proj_1",
  scope: { kind: "global" as const },
  objective: "Add dedupe",
  localContext,
  profile,
  thinkingDepth: "medium" as const,
};

describe("sanitizeDiagramProposals", () => {
  it("keeps valid proposals, drops malformed and duplicate ones, and caps the count", () => {
    const result = sanitizeDiagramProposals([
      goodProposal,
      { ...goodProposal, title: "sync pipeline" },
      { title: "", prompt: "x", reason: "y" },
      "junk",
      { ...goodProposal, title: "Second" },
      { ...goodProposal, title: "Third" },
    ]);
    expect(result.map((item) => item.title)).toEqual(["Sync pipeline", "Second"]);
    expect(sanitizeDiagramProposals("not an array")).toEqual([]);
  });
});

describe("Plan diagrams", () => {
  it("returns proposals for a ready plan and teaches the model about them", async () => {
    const { complete, service } = planService(planOutput({ diagramProposals: [goodProposal, { nope: 1 }] }));
    const plan = await service.createPlan({ ...planInput, diagramTool: true });
    expect(plan.status).toBe("ready");
    expect(plan.diagramProposals?.map((item) => item.title)).toEqual(["Sync pipeline"]);
    expect(complete.mock.calls[0]![1].systemPrompt).toContain("diagramProposals");
  });

  it("offers nothing and returns nothing when the host did not ask for diagrams", async () => {
    const { complete, service } = planService(planOutput({ diagramProposals: [goodProposal] }));
    const plan = await service.createPlan(planInput);
    expect(plan.diagramProposals).toBeUndefined();
    expect(complete.mock.calls[0]![1].systemPrompt).not.toContain("diagramProposals");
  });

  it("never attaches a diagram to a plan that still needs clarification", async () => {
    const question = { id: "q_1", question: "Which store?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };
    const { service } = planService(planOutput({ diagramProposals: [goodProposal] }, [question]));
    const plan = await service.createPlan({ ...planInput, diagramTool: true });
    expect(plan.status).toBe("needs_clarification");
    expect(plan.diagramProposals).toBeUndefined();
  });
});

describe("Debug diagrams", () => {
  const session = {
    hypotheses: [{ id: "hyp_a", summary: "Null owner", confidence: 0.7, evidence: [] }],
    instrumentation: [],
    bugDescription: "boom",
  } as unknown as DebugSession;

  function debugGateway(payload: Record<string, unknown>) {
    const requests: Array<{ systemPrompt: string; toolProps: string[] }> = [];
    const gateway = {
      complete: vi.fn(async (_profile: unknown, request: {
        systemPrompt: string;
        structured?: { tools: Array<{ function: { parameters: { properties: Record<string, unknown> } } }> };
      }) => {
        requests.push({
          systemPrompt: request.systemPrompt,
          toolProps: Object.keys(request.structured?.tools[0]?.function.parameters.properties ?? {}),
        });
        return {
          requestId: "r",
          provider: "p",
          model: "m",
          latencyMs: 1,
          toolName: "submit_root_cause",
          usage: { inputTokens: 1, outputTokens: 20 },
          output: JSON.stringify(payload),
        };
      }),
    };
    return { gateway, requests };
  }

  const answer = { chosenRootCauseId: "hyp_a", proposedFixSummary: "Guard owner", touchedFiles: ["a.ts"] };
  const diagram = { ...goodProposal, kind: "explain", title: "Failure path" };

  it("returns the agent's causal-chain diagram when offered", async () => {
    const { gateway, requests } = debugGateway({ ...answer, diagramProposals: [diagram, { ...diagram, title: "Second" }] });
    const result = await new DebugHypothesisService(gateway as never).chooseRootCauseFromLogs({
      projectId: "proj", session, logs: [], profile, thinkingDepth: "medium", diagramTool: true,
    });
    expect(result.diagramProposals?.map((item) => item.title)).toEqual(["Failure path"]);
    expect(requests[0]!.toolProps).toContain("diagramProposals");
    expect(requests[0]!.systemPrompt).toContain("diagramProposals");
  });

  it("does not expose the option, nor return a diagram, when not offered", async () => {
    const { gateway, requests } = debugGateway({ ...answer, diagramProposals: [diagram] });
    const result = await new DebugHypothesisService(gateway as never).chooseRootCauseFromLogs({
      projectId: "proj", session, logs: [], profile, thinkingDepth: "medium",
    });
    expect(result.diagramProposals).toBeUndefined();
    expect(requests[0]!.toolProps).not.toContain("diagramProposals");
  });
});
