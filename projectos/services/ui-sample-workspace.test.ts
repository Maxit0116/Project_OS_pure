import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ProjectOSError } from "../errors.js";
import { ProjectOSLocalApi } from "./project-os-local-api.js";
import { ensureWorkspaceBootstrapped } from "./workspace-bootstrap.js";
import { readUiSampleWorkspaceFlag } from "./ui-sample-workspace.js";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makePresentationWorkspace(options?: {
  withUiSampleManifest?: boolean;
}): string {
  const root = mkdtempSync(join(tmpdir(), "projectos-ui-sample-"));
  temporaryRoots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"name":"ui-sample-flag","type":"module"}\n');
  writeFileSync(join(root, "src", "app.ts"), "export const ok = true;\n");
  ensureWorkspaceBootstrapped(root);
  // Force presentationMode like sample-graph-saas / demos — must NOT imply ui sample.
  const projectPath = join(root, ".projectos", "project.json");
  const project = JSON.parse(readFileSync(projectPath, "utf8")) as {
    presentationMode?: boolean;
  };
  project.presentationMode = true;
  writeFileSync(projectPath, `${JSON.stringify(project, null, 2)}\n`);
  if (options?.withUiSampleManifest) {
    writeFileSync(
      join(root, ".projectos", "ui-sample-manifest.json"),
      `${JSON.stringify(
        {
          version: 1,
          id: "sample-ui-workbench",
          name: "Atlas Commerce UI Showcase",
          hydrateAllModules: true,
        },
        null,
        2,
      )}\n`,
    );
  }
  return root;
}

describe("ui sample workspace detection", () => {
  it("reads the marker from disk without going through getFileContent", () => {
    const root = makePresentationWorkspace({ withUiSampleManifest: true });
    expect(readUiSampleWorkspaceFlag(join(root, ".projectos"))).toBe(true);
    expect(
      readUiSampleWorkspaceFlag(join(makePresentationWorkspace(), ".projectos")),
    ).toBe(false);
  });

  it("openWorkspace sets uiSampleWorkspace from the marker; getFileContent still protects .projectos", async () => {
    const sampleRoot = makePresentationWorkspace({ withUiSampleManifest: true });
    const normalRoot = makePresentationWorkspace();
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: normalRoot });

    const sample = await api.openWorkspace(sampleRoot);
    expect(sample.uiSampleWorkspace).toBe(true);
    expect(sample.presentationMode).toBe(true);
    await expect(
      api.getFileContent(sample.projectId, ".projectos/ui-sample-manifest.json"),
    ).rejects.toMatchObject({
      code: "file_not_found",
    } satisfies Partial<ProjectOSError>);

    const normal = await api.openWorkspace(normalRoot);
    expect(normal.uiSampleWorkspace).toBe(false);
    expect(normal.presentationMode).toBe(true);
  });

  it("sample-graph-saas stays false even with presentationMode", async () => {
    const sampleGraphSaas = resolve("..", "sample-graph-saas");
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: sampleGraphSaas });
    const project = await api.openSampleWorkspace();
    expect(project.presentationMode).toBe(true);
    expect(project.uiSampleWorkspace).toBe(false);
    await expect(
      api.getFileContent(project.projectId, ".projectos/ui-sample-manifest.json"),
    ).rejects.toMatchObject({ code: "file_not_found" });
  });

  it("committed sample-ui-workbench is detected as a UI sample workspace", async () => {
    const sampleUi = resolve("..", "sample-ui-workbench");
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: sampleUi });
    const project = await api.openWorkspace(sampleUi);
    expect(project.projectId).toBe("sample-ui-workbench");
    expect(project.uiSampleWorkspace).toBe(true);
    await expect(
      api.getFileContent(project.projectId, ".projectos/project.json"),
    ).rejects.toMatchObject({ code: "file_not_found" });
  });

  it("openWorkspace(sample-ui-workbench) exposes wireframe packs with screens + gaps", async () => {
    const sampleUi = resolve("..", "sample-ui-workbench");
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: sampleUi });
    const project = await api.openWorkspace(sampleUi);
    const packs = await api.listWireframePacks(project.projectId);
    expect(packs.length).toBeGreaterThan(0);
    expect(packs.some((pack) => pack.id === "wfp_sample_team_board")).toBe(true);

    const pack = await api.getWireframePack(project.projectId, "wfp_sample_team_board");
    expect(pack).not.toBeNull();
    expect(pack!.screens.length).toBeGreaterThanOrEqual(4);
    expect(pack!.screens.every((screen) => Boolean(screen.htmlRelPath))).toBe(true);
    expect(
      pack!.screens.every((screen) =>
        screen.htmlRelPath.includes(".projectos/wireframes/wfp_sample_team_board/"),
      ),
    ).toBe(true);

    const gaps = await api.listWireframeGaps(project.projectId, "wfp_sample_team_board");
    expect(gaps.length).toBeGreaterThan(0);
  });
});
