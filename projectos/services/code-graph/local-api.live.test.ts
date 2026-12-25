import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { lookupSymbols, codeImpact, suggestedTestsFromIndex } from "../code-intelligence/index.js";
import { retrieveForUtterance } from "../retrieval/broker.js";
import { ProjectOSLocalApi } from "../project-os-local-api.js";
import { copySampleTree } from "../../test-support/copy-sample.js";
import { stopCodeGraphWorkspace } from "./lifecycle.js";

const live = process.env.PROJECTOS_CODEGRAPH_IN_TEST === "1";
const sampleRoot = resolve("..", "sample-graph-saas");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    stopCodeGraphWorkspace(root);
    rmSync(root, { recursive: true, force: true });
  }
});

describe.skipIf(!live)("code graph LocalApi sample probe", () => {
  it("opens a real workspace, reports graph status, and returns file facts", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-codegraph-sample-"));
    roots.push(root);
    copySampleTree(sampleRoot, root);
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: root });
    const openedAt = Date.now();
    const project = await api.openSampleWorkspace();
    expect(Date.now() - openedAt).toBeLessThan(5_000);

    let status = await api.getCodeGraphStatus(project.projectId);
    for (let i = 0; i < 40 && !status.available && status.indexState !== "failed"; i += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
      status = await api.getCodeGraphStatus(project.projectId);
    }
    expect(status.failureReason).toBeNull();
    expect(status.available).toBe(true);
    expect(status.backend).toBe("codegraph");
    expect(status.engineVersion).toBe("1.6.7");
    expect(status.fileCount).toBeGreaterThan(0);

    const found = lookupSymbols({
      workspaceRoot: root,
      projectId: project.projectId,
      name: "getTeamOverview",
    });
    expect(found.symbols.some((symbol) => symbol.path === "lib/team.ts" && symbol.startLine === 49)).toBe(true);

    const facts = await api.getCodeGraphFileFacts(project.projectId, "lib/team.ts");
    expect(facts.symbols.some((symbol) => symbol.name === "getTeamOverview")).toBe(true);

    const impact = codeImpact({
      workspaceRoot: root,
      projectId: project.projectId,
      path: "lib/team.ts",
      symbolName: "getTeamOverview",
    });
    expect(impact.files).toBeTruthy();
    expect(Array.isArray(impact.callers)).toBe(true);

    const graph = await api.getProjectGraph(project.projectId);
    expect(graph.edges.length).toBeGreaterThan(0);
    const retrieval = retrieveForUtterance(
      {
        workspaceRoot: root,
        project,
        graph,
      } as Parameters<typeof retrieveForUtterance>[0],
      "getTeamOverview",
      "ask",
    );
    expect(retrieval.summary.codeGraph?.backend).toBe("codegraph");
    expect(retrieval.summary.codeGraph?.truncated).toBe(false);

    const suggested = suggestedTestsFromIndex({
      workspaceRoot: root,
      projectId: project.projectId,
      plannedPaths: ["src/hello.js"],
    });
    expect(suggested).toContain("src/hello.test.js");

    await api.updateSettings(project.projectId, { codeGraph: { enabled: false } });
    const disabled = await api.getCodeGraphStatus(project.projectId);
    expect(disabled.enabled).toBe(false);
    expect(disabled.backend).toBe("legacy");
    const legacy = lookupSymbols({
      workspaceRoot: root,
      projectId: project.projectId,
      name: "getTeamOverview",
    });
    expect(legacy.symbols.some((symbol) => symbol.path === "lib/team.ts" && symbol.startLine === 49)).toBe(true);
  }, 30_000);
});
