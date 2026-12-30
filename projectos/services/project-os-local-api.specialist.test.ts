import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createDefaultSettings } from "../contracts/settings.js";
import { copySampleTree } from "../test-support/copy-sample.js";
import { ProjectOSLocalApi } from "./project-os-local-api.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");
const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function copySampleWorkspace(): string {
  const tempRoot = mkdtempSync(join(tmpdir(), "projectos-specialist-"));
  temporaryRoots.push(tempRoot);
  const workspaceRoot = join(tempRoot, "sample-graph-saas");
  copySampleTree(sampleWorkspaceRoot, workspaceRoot);
  const project = JSON.parse(
    readFileSync(join(workspaceRoot, ".projectos", "project.json"), "utf8"),
  ) as { projectId: string };
  const settings = createDefaultSettings(project.projectId, false);
  settings.execution.mode = "fixture";
  settings.modelProfiles = [];
  writeFileSync(
    join(workspaceRoot, ".projectos", "settings.json"),
    JSON.stringify(settings, null, 2),
    "utf8",
  );
  return workspaceRoot;
}

describe("ProjectOSLocalApi specialist domain playbook", { timeout: 60_000 }, () => {
  it("round-trips the four specialist APIs", async () => {
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: copySampleWorkspace() });
    const project = await api.openSampleWorkspace();

    const list = await api.listDomainPlaybooks({ projectId: project.projectId });
    expect(list.playbooks.map((p) => p.id)).toContain("ecommerce");

    const initial = await api.getSpecialistState({
      projectId: project.projectId,
      playbookId: "ecommerce",
      language: "zh",
    });
    expect(initial.playbook.name).toBe("电商");
    expect(initial.autonomy).toBe("standard");

    const settings = await api.updateSpecialistSettings({
      projectId: project.projectId,
      autonomy: "hands_off",
    });
    expect(settings.autonomy).toBe("hands_off");

    const resolved = await api.resolveSpecialistProposal({
      projectId: project.projectId,
      playbookId: "ecommerce",
      topicId: "business_model",
      resolution: { kind: "adopt" },
    });
    expect(resolved.autonomy).toBe("hands_off");
    expect(resolved.topics.find((t) => t.topicId === "business_model")!.status).toBe("decided");

    expect(list.playbooks.map((p) => p.id)).toContain("game_design");
    await api.updateSpecialistSettings({
      projectId: project.projectId,
      review: { playbookId: "game_design", reviewed: true },
    });
    const reviewed = await api.getSpecialistState({
      projectId: project.projectId,
      playbookId: "game_design",
    });
    expect(reviewed.playbook.reviewStatus).toBe("reviewed");
    await expect(
      api.updateSpecialistSettings({ projectId: project.projectId }),
    ).rejects.toBeTruthy();

    await expect(
      api.getSpecialistState({ projectId: project.projectId, playbookId: "nope" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("adds playbook proposals only for playbook-carrying specialists, records decisions on confirm, and injects the runtime brief", async () => {
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: copySampleWorkspace() });
    const project = await api.openSampleWorkspace();
    const prompt = "Build me an online store to sell candles";

    const specialist = await api.createWorkforceAgent({
      projectId: project.projectId,
      draft: {
        displayName: "E-commerce Specialist",
        instructions: "You are an e-commerce specialist.",
        skillIds: [],
        mcpServerIds: [],
        playbookIds: ["ecommerce"],
      },
    });
    expect(specialist.config.playbookIds).toEqual(["ecommerce"]);
    const plain = await api.createWorkforceAgent({
      projectId: project.projectId,
      draft: {
        displayName: "Plain agent",
        instructions: "x",
        skillIds: [],
        mcpServerIds: [],
      },
    });
    expect(plain.config.playbookIds).toBeUndefined();

    const general = await api.refinePrompt({ projectId: project.projectId, rawPrompt: prompt });
    expect(general.alignment?.items.some((i) => i.id.startsWith("pb:"))).toBe(false);
    const withPlain = await api.refinePrompt({
      projectId: project.projectId,
      rawPrompt: prompt,
      workforceAgentDefinitionId: plain.definitionId,
    });
    expect(withPlain.alignment?.questions.some((q) => q.id.startsWith("pbq:"))).toBe(false);

    const refinement = await api.refinePrompt({
      projectId: project.projectId,
      rawPrompt: prompt,
      workforceAgentDefinitionId: specialist.definitionId,
    });
    const alignment = refinement.alignment!;
    const fork = alignment.questions.find((q) => q.id === "pbq:ecommerce:business_model")!;
    expect(fork).toBeDefined();
    expect(api.alignmentAllowsAutomaticSkip(refinement)).toBe(false);

    const confirmed = await api.confirmAlignment({
      contractId: alignment.id,
      refinementId: refinement.id,
      items: alignment.items.map((item) => ({ id: item.id, selected: item.selected })),
      answers: alignment.questions
        .filter((q) => q.blocking !== false)
        .map((q) => ({
          questionId: q.id,
          selectedOptionId: q.options![0]!.id,
          answer: q.options![0]!.label,
        })),
    });
    expect(confirmed.alignment!.status).toBe("confirmed");

    const state = await api.getSpecialistState({
      projectId: project.projectId,
      playbookId: "ecommerce",
    });
    expect(state.topics.find((t) => t.topicId === "business_model")!.status).toBe("decided");
    expect(state.agentDefaults.length).toBeGreaterThan(0);

    const brief = (
      api as unknown as {
        resolveWorkforceRunOptions(
          workspace: unknown,
          id: string,
        ): { workforceInstructions?: string };
      }
    ).resolveWorkforceRunOptions(
      (api as unknown as { workspacesByProjectId: Map<string, unknown> }).workspacesByProjectId.get(
        project.projectId,
      ),
      specialist.definitionId,
    );
    expect(brief.workforceInstructions).toContain("You are an e-commerce specialist.");
    expect(brief.workforceInstructions).toContain("Domain playbook: E-commerce");
    expect(brief.workforceInstructions).toContain("business_model → adopted (owner)");
  });
});
