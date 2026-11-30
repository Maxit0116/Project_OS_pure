import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import type { NodeContextBundle } from "../../contracts/local-context.js";
import {
  projectNodeContextForTask,
  summarizeProjectedNodeConsultation,
} from "./host-node-context.js";

function sampleBundle(overrides: Partial<NodeContextBundle> = {}): NodeContextBundle {
  const loginContent = "export default function Login() { return null }\n";
  const adminContent = "export default function Admin() { return null }\n";
  const hashInputBase = {
    version: "0.2.0" as const,
    projectId: "project_1",
    assembledAt: "2026-11-04T00:00:00.000Z",
    scope: { kind: "node" as const, nodeId: "feat_login" },
    responseLanguage: "en",
    project: {
      displayName: "Sample",
      framework: "nextjs-app" as const,
      description: {
        content: "A sample project",
        source: "derived" as const,
        estimatedTokens: Math.ceil([..."A sample project"].length / 4),
      },
      synopsis: "Sample synopsis",
      synopsisSource: "derived_project_graph" as const,
      graphAnalyzedAt: "2026-11-04T00:00:00.000Z",
      graphAnalysisStatus: "complete" as const,
      synopsisOmittedNodeCount: 0,
    },
    neighborhood: {
      selected: {
        id: "feat_login",
        name: "Login",
        summary: "Login page",
        status: "active" as const,
      },
      parent: {
        id: "container_web",
        name: "Web",
        summary: "Web app",
        status: "active" as const,
      },
      children: [],
      childrenCoverage: {
        totalCount: 0,
        includedCount: 0,
        omittedCount: 0,
        estimatedTokensIncluded: 0,
      },
      upstream: [],
      downstream: [],
      unresolvedNodeIds: [],
    },
    fileManifest: [
      {
        path: "app/login/page.tsx",
        relationship: "connected" as const,
        linkedRole: "primary" as const,
        disposition: "exact" as const,
        byteLength: Buffer.byteLength(loginContent, "utf8"),
        sha256: `sha256:${createHash("sha256").update(loginContent).digest("hex")}`,
        includedByteLength: Buffer.byteLength(loginContent, "utf8"),
        content: loginContent,
      },
      {
        path: "app/admin/page.tsx",
        relationship: "connected" as const,
        linkedRole: "supporting" as const,
        disposition: "exact" as const,
        byteLength: Buffer.byteLength(adminContent, "utf8"),
        sha256: `sha256:${createHash("sha256").update(adminContent).digest("hex")}`,
        includedByteLength: Buffer.byteLength(adminContent, "utf8"),
        content: adminContent,
      },
    ],
    allowedReadPaths: ["app/login/page.tsx", "app/admin/page.tsx"],
    allowedWritePaths: [] as string[],
    budget: {
      estimator: "unicode_chars_div_4_v1" as const,
      descriptionEstimatedTokens: Math.ceil([..."A sample project"].length / 4),
      selectedEstimatedTokens: 0,
      connectedTokenLimit: 8_000,
      connectedEstimatedTokensIncluded: 20,
      connectedFileLimit: 8,
    },
  };
  // Hash is recomputed by the projector; a placeholder is fine for the input.
  return {
    ...hashInputBase,
    bundleHash: "sha256:" + "ab".repeat(32),
    ...overrides,
  } as NodeContextBundle;
}

describe("projectNodeContextForTask", () => {
  it("keeps only files the task may read and recomputes the hash", () => {
    const projected = projectNodeContextForTask(sampleBundle(), ["app/login/page.tsx"]);
    expect(projected.fileManifest.map((file) => file.path)).toEqual(["app/login/page.tsx"]);
    expect(projected.allowedReadPaths).toEqual(["app/login/page.tsx"]);
    expect(projected.allowedWritePaths).toEqual([]);
    expect(projected.fileManifest[0]?.content).toContain("Login");
    expect(projected.neighborhood.selected.id).toBe("feat_login");
    expect(projected.bundleHash).toMatch(/^sha256:[a-f0-9]{64}$/u);
  });

  it("returns an empty file manifest when no paths intersect", () => {
    const projected = projectNodeContextForTask(sampleBundle(), ["other/file.ts"]);
    expect(projected.fileManifest).toEqual([]);
    expect(projected.allowedReadPaths).toEqual([]);
  });
});

describe("summarizeProjectedNodeConsultation", () => {
  it("answers from the projected paths only", () => {
    const projected = projectNodeContextForTask(sampleBundle(), ["app/login/page.tsx"]);
    const result = summarizeProjectedNodeConsultation(projected, "Where is the login page?");
    expect(result.sourcePaths).toEqual(["app/login/page.tsx"]);
    expect(result.answer).toContain("Login");
    expect(result.answer).toContain("app/login/page.tsx");
    expect(result.answer).not.toContain("app/admin/page.tsx");
  });
});
