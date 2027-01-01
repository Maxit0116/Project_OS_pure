import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDefaultSettings } from "../contracts/settings.js";
import { emptyCodeGraphStatus } from "../contracts/code-graph.js";
import * as lifecycle from "./code-graph/lifecycle.js";
import type { ModelGateway } from "./model-gateway/index.js";
import { ProjectOSLocalApi } from "./project-os-local-api.js";
import { ensureWorkspaceBootstrapped } from "./workspace-bootstrap.js";
import * as structureL2 from "./structure-graph-l2.js";

function makeTinyRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "open-deferral-"));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"name":"defer","type":"module"}\n');
  writeFileSync(join(root, "src", "app.ts"), "export const ok = true;\n");
  return root;
}

function writeMockModelSettings(root: string, projectId: string): void {
  const settings = createDefaultSettings(projectId, false);
  settings.modelProfiles = [
    {
      id: "model_mock",
      name: "Mock",
      provider: "custom",
      apiFormat: "openai_chat",
      model: "mock",
      baseUrl: "http://127.0.0.1:9",
      apiKeyRef: "secret://mock",
      isDefault: true,
    },
  ];
  settings.execution.defaultModelProfileId = "model_mock";
  writeFileSync(
    join(root, ".projectos", "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
}

function mockGateway() {
  const complete = vi.fn(async (_profile, request) => {
    const task = (request.input as { task?: string }).task;
    const output =
      task === "structure_graph_round_a"
        ? JSON.stringify({
            architecture: {
              notation: "c4",
              defaultLevel: "context",
              layers: [{ id: "application", label: "Application", order: 0, description: "" }],
            },
            nodes: [
              {
                id: "system_root",
                name: "Defer app",
                level: "context",
                elementType: "software_system",
                description: "",
                summary: "",
                responsibility: "",
                layer: "application",
              },
            ],
            edges: [],
          })
        : JSON.stringify({ components: [], edges: [] });
    return {
      requestId: "req",
      provider: "mock",
      model: "mock",
      output,
      usage: { inputTokens: 1, outputTokens: 1 },
      latencyMs: 1,
    };
  });
  return { complete, gateway: { complete } as unknown as ModelGateway };
}

describe("openWorkspace background deferral", () => {
  const prevCodeGraphInTest = process.env.PROJECTOS_CODEGRAPH_IN_TEST;

  beforeEach(() => {
    process.env.PROJECTOS_CODEGRAPH_IN_TEST = "1";
  });

  afterEach(() => {
    if (prevCodeGraphInTest === undefined) {
      delete process.env.PROJECTOS_CODEGRAPH_IN_TEST;
    } else {
      process.env.PROJECTOS_CODEGRAPH_IN_TEST = prevCodeGraphInTest;
    }
    vi.restoreAllMocks();
  });

  it("returns before CodeGraph async start and structure scan inventory run", async () => {
    const root = makeTinyRepo();
    const bootstrap = ensureWorkspaceBootstrapped(root);
    writeMockModelSettings(root, bootstrap.projectId);
    const { gateway } = mockGateway();

    const codeGraphAsync = vi
      .spyOn(lifecycle, "startCodeGraphWorkspaceAsync")
      .mockResolvedValue({ ...emptyCodeGraphStatus(null), enabled: true });
    const listRepoFiles = vi.spyOn(structureL2, "listRepoFiles");

    const api = new ProjectOSLocalApi({ modelGateway: gateway });
    const project = await api.openWorkspace(root);

    expect(project.workspaceRoot).toBe(root);
    // openWorkspace schedules work on setImmediate; the awaiting test
    // continuation is still a microtask, so background work has not run yet.
    expect(codeGraphAsync).not.toHaveBeenCalled();
    expect(listRepoFiles).not.toHaveBeenCalled();

    await new Promise<void>((resolve) => setImmediate(resolve));
    await api.awaitStructureScan(project.projectId);

    expect(codeGraphAsync).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceRoot: root }),
    );
    expect(listRepoFiles).toHaveBeenCalled();
  });
});
