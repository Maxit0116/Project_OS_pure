import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ProjectOSLocalApi } from "../project-os-local-api.js";
import { copySampleTree } from "../../test-support/copy-sample.js";
import { stopCodeGraphWorkspace } from "./lifecycle.js";

const live = process.env.PROJECTOS_CODEGRAPH_ASK_LIVE === "1";
const sampleRoot = resolve("..", "sample-graph-saas");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    stopCodeGraphWorkspace(root);
    rmSync(root, { recursive: true, force: true });
  }
});

describe.skipIf(!live)("code graph Ask quote live", () => {
  it("cites the current path and line, then drops a stale quote after an edit", async () => {
    const apiKey = readLocalModelKey();
    if (!apiKey) throw new Error("local model key is not available");

    const root = mkdtempSync(join(tmpdir(), "projectos-codegraph-ask-"));
    roots.push(root);
    copySampleTree(sampleRoot, root);
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: root });
    const project = await api.openSampleWorkspace();
    let status = await api.getCodeGraphStatus(project.projectId);
    for (let i = 0; i < 40 && !status.available && status.indexState !== "failed"; i += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
      status = await api.getCodeGraphStatus(project.projectId);
    }
    expect(status.backend).toBe("codegraph");

    const profileId = "deepseek-v4-flash";
    await api.setSecret(`model_profile:${profileId}`, apiKey);
    await api.updateSettings(project.projectId, {
      presentationMode: false,
      modelProfiles: [
        {
          id: profileId,
          name: "DeepSeek V4 Flash",
          provider: "custom",
          apiFormat: "openai_chat",
          displayName: "DeepSeek V4 Flash",
          model: "deepseek-v4-flash",
          baseUrl: "https://api.deepseek.com",
          apiKeyRef: `model_profile:${profileId}`,
          isDefault: true,
        },
      ],
      execution: {
        mode: "model",
        defaultModelProfileId: profileId,
        defaultAgentProfileId: "default-feature",
        thinkingDepth: "off",
      },
    });

    const beforeAsk = await api.getCodeGraphStatus(project.projectId);
    expect(beforeAsk.backend).toBe("codegraph");

    const first = await api.askAgent({
      projectId: project.projectId,
      scope: { kind: "global" },
      question: "Where is getTeamOverview defined? Cite the file path and line number.",
      language: { mode: "override", tag: "en" },
      exploration: { maxRounds: 1 },
    });
    expect(first.answer).toMatch(/lib\/team\.ts/);
    expect(first.answer).toMatch(/\b49\b/);
    expect(first.retrievalSummary?.codeGraph?.backend).toBe("codegraph");

    const teamPath = join(root, "lib/team.ts");
    const original = readFileSync(teamPath, "utf8");
    writeFileSync(teamPath, `// moved\n${original}`, "utf8");

    const second = await api.askAgent({
      projectId: project.projectId,
      scope: { kind: "global" },
      question: "Where is getTeamOverview defined now? Cite the current file path and line number.",
      language: { mode: "override", tag: "en" },
      exploration: { maxRounds: 1 },
    });
    expect(second.answer).toMatch(/lib\/team\.ts/);
    expect(second.answer).toMatch(/\b50\b/);
    expect(second.answer).not.toMatch(/lib\/team\.ts:49\b/);
  }, 120_000);
});

function readLocalModelKey(): string | null {
  const candidates = [
    resolve("..", "deepseek_api.md"),
    resolve(".env.local"),
  ];
  for (const path of candidates) {
    try {
      const raw = readFileSync(path, "utf8");
      const match = raw.match(/sk-[A-Za-z0-9]+/);
      if (match) return match[0];
      const env = raw.match(/DEEPSEEK_API_KEY\s*=\s*(\S+)/);
      if (env?.[1]) return env[1].replace(/^['"]|['"]$/g, "");
    } catch {
      /* try the next local file */
    }
  }
  return process.env.DEEPSEEK_API_KEY?.trim() || null;
}
