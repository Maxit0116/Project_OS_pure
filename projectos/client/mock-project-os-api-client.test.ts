import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ContextPayloadSchema } from "../contracts/context.js";
import { ProjectGraphSchema } from "../contracts/graph.js";
import { PromptRefinementSchema } from "../contracts/prompt-refinement.js";
import { ProjectOSProjectSchema } from "../contracts/project.js";
import { SemanticTreeSchema } from "../contracts/semantic-tree.js";
import { ProjectOSLocalApi } from "../services/index.js";
import {
  MOCK_SAMPLE_WORKSPACE_ROOT,
  MockProjectOSApiClient,
} from "./mock-project-os-api-client.js";
import settingsFixture from "./sample-projectos-fixtures/settings.json" with {
  type: "json",
};
import { copySampleTree } from "../test-support/copy-sample.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");
const googleLoginPrompt =
  "Add Google login and redirect users to profile after successful sign in.";
const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("MockProjectOSApiClient parity", () => {
  it("returns schema-valid, shape-consistent data for the frontend mock path", async () => {
    const real = new ProjectOSLocalApi({ sampleWorkspaceRoot: copySampleWorkspace() });
    const mock = new MockProjectOSApiClient();

    const realProject = ProjectOSProjectSchema.parse(await real.openSampleWorkspace());
    const mockProject = ProjectOSProjectSchema.parse(await mock.openSampleWorkspace());
    const realGraph = ProjectGraphSchema.parse(
      await real.getProjectGraph(realProject.projectId),
    );
    const mockGraph = ProjectGraphSchema.parse(
      await mock.getProjectGraph(mockProject.projectId),
    );
    const realTree = SemanticTreeSchema.parse(
      await real.getSemanticTree(realProject.projectId),
    );
    const mockTree = SemanticTreeSchema.parse(
      await mock.getSemanticTree(mockProject.projectId),
    );
    const realContext = ContextPayloadSchema.parse(
      await real.getNodeContext(realProject.projectId, "feat_login"),
    );
    const mockContext = ContextPayloadSchema.parse(
      await mock.getNodeContext(mockProject.projectId, "feat_login"),
    );
    const realRefinement = PromptRefinementSchema.parse(
      await real.refinePrompt({
        projectId: realProject.projectId,
        nodeId: "feat_login",
        rawPrompt: googleLoginPrompt,
      }),
    );
    const mockRefinement = PromptRefinementSchema.parse(
      await mock.refinePrompt({
        projectId: mockProject.projectId,
        nodeId: "feat_login",
        rawPrompt: googleLoginPrompt,
      }),
    );

    // Mock uses a stable sentinel root; real openSampleWorkspace uses a temp copy.
    expect(mockProject.workspaceRoot).toBe(MOCK_SAMPLE_WORKSPACE_ROOT);
    expect({ ...mockProject, workspaceRoot: realProject.workspaceRoot }).toEqual(
      realProject,
    );
    expect(mockGraph.nodes.map((node) => node.id)).toEqual(
      realGraph.nodes.map((node) => node.id),
    );
    expect(mockGraph.edges.map((edge) => edge.id)).toEqual(
      realGraph.edges.map((edge) => edge.id),
    );
    expect(mockTree.roots.map((root) => root.id)).toEqual(
      realTree.roots.map((root) => root.id),
    );
    expect(mockContext.scope).toBe(realContext.scope);
    expect(mockContext.nodeId).toBe(realContext.nodeId);
    expect(mockContext.linkedFiles.map((file) => file.path)).toEqual(
      realContext.linkedFiles.map((file) => file.path),
    );
    expect(mockRefinement).toEqual(realRefinement);
  });

  it("answers node questions and drafts intents without a configured model", async () => {
    const mock = new MockProjectOSApiClient();
    const project = await mock.openSampleWorkspace();
    const answer = await mock.askAgent({
      projectId: project.projectId,
      scope: { kind: "node", nodeId: "feat_login" },
      question: "这个节点做什么？",
      language: { mode: "auto" },
    });
    expect(answer.answer).toMatch(/身份与访问|演示/);
    expect(answer.answer).toMatch(/mock/);
    expect(answer.modelProfileId).toBe("mock-fixture");

    const intent = await mock.extractRequestIntent({
      projectId: project.projectId,
      rawRequest: "给登录加上失败提示",
      nodeId: "feat_login",
      executorSelection: { kind: "model", modelProfileId: "mock-fixture" },
    });
    expect(intent.status).toBe("draft");
    expect(intent.entryNodeId).toBe("feat_login");
    const approved = await mock.approveRequestIntent(
      project.projectId,
      intent.id,
      intent.revision,
    );
    expect(approved.status).toBe("approved");
  });

  it("assembles a local agent proposal from mock inventory without catalog crypto", async () => {
    const mock = new MockProjectOSApiClient();
    const project = await mock.openSampleWorkspace();
    const matched = await mock.assembleWorkforceAgent({
      projectId: project.projectId,
      prompt: "装配一个会做支付对账的专职 Agent",
      scope: "local",
    });
    expect(matched.bindings.some((binding) => binding.id === "payment-reconciliation")).toBe(
      true,
    );
    expect(
      matched.bindings.find((binding) => binding.id === "payment-reconciliation")?.matchReason,
    ).toBe("name_hit");

    const unmatched = await mock.assembleWorkforceAgent({
      projectId: project.projectId,
      prompt: "装配一个会做量子园艺的专职 Agent",
      scope: "local",
    });
    expect(unmatched.bindings).toEqual([]);
    expect(unmatched.rationale).toMatch(/No matching capabilities|confirm only/i);
  });
});

function copySampleWorkspace(): string {
  const tempRoot = mkdtempSync(join(tmpdir(), "projectos-client-"));
  temporaryRoots.push(tempRoot);
  const tempWorkspaceRoot = join(tempRoot, "sample-graph-saas");
  copySampleTree(sampleWorkspaceRoot, tempWorkspaceRoot);
  // Keep refinement on the mock's deterministic fixture path. Deleting settings is
  // not enough: bootstrap re-seeds model profiles from the sample workspace when
  // modelProfiles is empty (including local untracked sample settings.json).
  writeFileSync(
    join(tempWorkspaceRoot, ".projectos", "settings.json"),
    JSON.stringify(
      {
        ...settingsFixture,
        execution: {
          ...settingsFixture.execution,
          mode: "fixture",
        },
        modelProfiles: [
          {
            id: "parity-seed-block",
            name: "Parity Seed Block",
            provider: "custom",
            apiFormat: "openai_chat",
            displayName: "Parity Seed Block",
            model: "none",
            baseUrl: "https://example.invalid",
            apiKeyRef: "model_profile:parity-seed-block",
            isDefault: true,
          },
        ],
      },
      null,
      2,
    ),
  );
  return tempWorkspaceRoot;
}
