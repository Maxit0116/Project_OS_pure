import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  looksLikeDiagramRequest,
  looksLikeFunctionMapRequest,
} from "../../contracts/diagram-graph.js";
import {
  chooseDiagramStyle,
  collectWorkspaceDiagramContext,
  copyDiagramNotes,
  ensureUnifiedDiagramStyle,
  generateDiagramArtifact,
  getDiagramArtifact,
  getDiagramIndex,
  listDiagramArtifacts,
  readDiagramNotes,
  writeDiagramNotes,
  writeMinimalDiagramSkillPack,
} from "./index.js";
import { diagramSkillDir } from "./paths.js";
import { UNIFIED_DIAGRAM_STYLE_PROFILE } from "./unified-style-guide.js";

describe("diagram-graph intent", () => {
  it("routes descriptive diagram asks", () => {
    expect(looksLikeDiagramRequest("Draw me a sequence diagram of login")).toBe(
      true,
    );
    expect(looksLikeDiagramRequest("画一个架构示意图")).toBe(true);
  });

  it("prefers function map for structure asks", () => {
    expect(looksLikeFunctionMapRequest("show the current C4 function map")).toBe(
      true,
    );
    expect(looksLikeDiagramRequest("show the current C4 function map")).toBe(
      false,
    );
  });
});

describe("diagram-graph store + generate", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("auto-applies unified Project OS style and persists sample diagrams", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-"));
    roots.push(root);
    writeMinimalDiagramSkillPack(diagramSkillDir(root));

    const artifact = await generateDiagramArtifact({
      workspaceRoot: root,
      input: { prompt: "Sample architecture of Workbench → API → Skills" },
      useSample: true,
    });

    expect(artifact.html).toContain("<svg");
    expect(artifact.styleProfile).toBe(UNIFIED_DIAGRAM_STYLE_PROFILE);
    expect(artifact.isFallbackMock).toBe(true);
    expect(artifact.fallbackReason).toBe("use_sample_flag");
    expect(listDiagramArtifacts(root)).toHaveLength(1);
    expect(getDiagramArtifact(root, artifact.id)?.id).toBe(artifact.id);
    expect(getDiagramArtifact(root, artifact.id)?.isFallbackMock).toBe(true);
    const guide = readFileSync(
      join(diagramSkillDir(root), "references", "style-guide.md"),
      "utf8",
    );
    expect(guide).toContain("#181818");
    expect(guide).toContain("No upstream brand residue");
    expect(guide).not.toContain("#bf4520");
    expect(getDiagramIndex(root).styleProfile).toBe(UNIFIED_DIAGRAM_STYLE_PROFILE);
    expect(getDiagramIndex(root).styleProfileChosen).toBe(true);
  });

  it("coerces legacy style kinds to the unified Project OS skin", () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-"));
    roots.push(root);
    writeMinimalDiagramSkillPack(diagramSkillDir(root));
    const index = chooseDiagramStyle(root, { kind: "default" });
    expect(index.styleProfile).toBe(UNIFIED_DIAGRAM_STYLE_PROFILE);
    expect(ensureUnifiedDiagramStyle(root).styleProfileChosen).toBe(true);
    const skill = readFileSync(join(diagramSkillDir(root), "SKILL.md"), "utf8");
    expect(skill).toContain("project-os-unified-style");
    expect(existsSync(join(diagramSkillDir(root), "references", "style-guide.md"))).toBe(
      true,
    );
  });

  it("persists multi-block notes bound to a diagram", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-"));
    roots.push(root);
    writeMinimalDiagramSkillPack(diagramSkillDir(root));
    chooseDiagramStyle(root, { kind: "project-os-tech" });
    const artifact = await generateDiagramArtifact({
      workspaceRoot: root,
      input: { prompt: "Sample flow for notes" },
      useSample: true,
    });

    const notes = writeDiagramNotes(root, artifact.id, {
      blocks: [
        {
          id: "note_a",
          title: "Gate",
          body: "Auth before store",
          updatedAt: new Date().toISOString(),
        },
        {
          id: "note_b",
          title: "",
          body: "Second block",
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    expect(notes.blocks).toHaveLength(2);
    expect(readDiagramNotes(root, artifact.id).blocks[0]?.title).toBe("Gate");
    expect(getDiagramArtifact(root, artifact.id)?.hasNotes).toBe(true);

    const next = await generateDiagramArtifact({
      workspaceRoot: root,
      input: { prompt: "Sample flow for notes v2" },
      useSample: true,
    });
    const copied = copyDiagramNotes(root, artifact.id, next.id);
    expect(copied?.blocks).toHaveLength(2);
    expect(getDiagramArtifact(root, next.id)?.notes?.blocks[0]?.body).toBe(
      "Auth before store",
    );
  });

  it("ensure pack from vendor is idempotent", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-"));
    const vendor = mkdtempSync(join(tmpdir(), "projectos-diagram-vendor-"));
    roots.push(root, vendor);
    writeMinimalDiagramSkillPack(vendor);
    const { ensureDiagramDesignSkillPack } = await import("./ensure-skill-pack.js");
    const first = await ensureDiagramDesignSkillPack({
      workspaceRoot: root,
      vendorRoot: vendor,
      offline: true,
    });
    const second = await ensureDiagramDesignSkillPack({
      workspaceRoot: root,
      vendorRoot: vendor,
      offline: true,
    });
    expect(first.installedNow).toBe(true);
    expect(second.installedNow).toBe(false);
    expect(second.status.hasReferences).toBe(true);
  });

  it("injects type ref, primitives, reskinned example, and repairs verification failures", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-"));
    const vendor = mkdtempSync(join(tmpdir(), "projectos-diagram-vendor-"));
    roots.push(root, vendor);
    writeMinimalDiagramSkillPack(vendor);
    mkdirSync(join(vendor, "assets"), { recursive: true });
    writeFileSync(
      join(vendor, "references", "type-sequence.md"),
      "# Sequence Reference\nUse activation bars and dashed returns.\n",
      "utf8",
    );
    writeFileSync(
      join(vendor, "references", "primitives-core.md"),
      "# Core Primitives\nOrthogonal elbows r=8.\n",
      "utf8",
    );
    writeFileSync(
      join(vendor, "assets", "template-dark.html"),
      "<!DOCTYPE html><html><body style='background:#2d3142'></body></html>",
      "utf8",
    );
    writeFileSync(
      join(vendor, "assets", "example-sequence-dark.html"),
      "<!DOCTYPE html><html><title>Sequence · Diagram Design</title><body style='color:#f08a59'></body></html>",
      "utf8",
    );

    const calls: Array<{ systemPrompt?: string; input: unknown; requestKind: string; maxOutputTokens?: number }> = [];
    const fakeGateway = {
      complete: async (
        _profile: unknown,
        req: { systemPrompt?: string; input: unknown; requestKind: string; maxOutputTokens?: number },
      ) => {
        calls.push(req);
        if (calls.length === 1) {
          // Intentionally missing viewBox and leaking upstream brand to trigger repair.
          return {
            output: "<!DOCTYPE html><html><body><svg><text>Diagram Design</text></svg></body></html>",
          };
        }
        return {
          output:
            '<!DOCTYPE html><html><body><svg viewBox="0 0 640 320" role="img"><rect width="100" height="40" fill="#1c1c1c" /></svg></body></html>',
        };
      },
    };
    const fakeProfile = { id: "test-profile" } as never;

    const artifact = await generateDiagramArtifact({
      workspaceRoot: root,
      vendorRoot: vendor,
      input: {
        prompt: "Bearer token refresh on 401",
        diagramTypeHint: "sequence",
      },
      gateway: fakeGateway as never,
      profile: fakeProfile,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.requestKind).toBe("change_generation");
    expect(calls[0]?.maxOutputTokens).toBe(16_000);
    expect(calls[0]?.systemPrompt).toContain("project-os-unified-style");
    expect(calls[0]?.systemPrompt).toContain("Use activation bars and dashed returns.");
    expect(calls[0]?.systemPrompt).toContain("Orthogonal elbows r=8.");
    // Reskinned example & template must not leak upstream brand or tangerine.
    expect(calls[0]?.systemPrompt).not.toContain("#f08a59");
    expect(calls[0]?.systemPrompt).not.toContain("#2d3142");
    expect(calls[0]?.systemPrompt).toContain("#d3a76a");
    expect(String(calls[1]?.input)).toContain("REPAIR REQUIRED");
    expect(String(calls[1]?.input)).toContain("viewBox");
    expect(artifact.html).toContain('viewBox="0 0 640 320"');
    expect(artifact.visualType).toBe("sequence");
  });

  it("throws instead of silently falling back when model never returns SVG HTML", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-"));
    const vendor = mkdtempSync(join(tmpdir(), "projectos-diagram-vendor-"));
    roots.push(root, vendor);
    writeMinimalDiagramSkillPack(vendor);

    const fakeGateway = {
      complete: async () => ({ output: "Sure, I can help you with that diagram!" }),
    };

    await expect(
      generateDiagramArtifact({
        workspaceRoot: root,
        vendorRoot: vendor,
        input: { prompt: "Draw an architecture diagram", diagramTypeHint: "architecture" },
        gateway: fakeGateway as never,
        profile: { id: "test-profile" } as never,
        maxRepairAttempts: 1,
      }),
    ).rejects.toThrow(/Diagram generation failed/);
  });

  it("collects compact workspace context from graph.json and semantic-tree.json", () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-ctx-"));
    roots.push(root);
    mkdirSync(join(root, ".projectos"), { recursive: true });
    writeFileSync(
      join(root, ".projectos", "graph.json"),
      JSON.stringify({
        projectName: "DemoApp",
        architecture: { layers: [{ id: "app", label: "Application" }] },
        nodes: [
          { id: "n1", name: "Web", level: "container", summary: "React UI" },
          { id: "n2", name: "API", level: "container", summary: "REST backend" },
        ],
        edges: [{ source: "n1", target: "n2", label: "HTTPS" }],
      }),
      "utf8",
    );
    writeFileSync(
      join(root, ".projectos", "semantic-tree.json"),
      JSON.stringify({
        roots: [{ label: "auth", kind: "folder", children: [{ label: "login", kind: "feature" }] }],
      }),
      "utf8",
    );
    const ctx = collectWorkspaceDiagramContext(root);
    expect(ctx).toContain("DemoApp");
    expect(ctx).toContain("Web: React UI");
    expect(ctx).toContain("Web -> API (HTTPS)");
    expect(ctx).toContain("auth: login");
  });

  it("refines an existing diagram incrementally and preserves notebook notes", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-refine-"));
    const vendor = mkdtempSync(join(tmpdir(), "projectos-diagram-vendor-"));
    roots.push(root, vendor);
    writeMinimalDiagramSkillPack(vendor);

    const base = await generateDiagramArtifact({
      workspaceRoot: root,
      input: { prompt: "Initial architecture", diagramTypeHint: "architecture" },
      useSample: true,
    });
    writeDiagramNotes(root, base.id, {
      blocks: [
        {
          id: "n1",
          title: "Cache",
          body: "Add Redis between API and DB",
          updatedAt: new Date().toISOString(),
        },
      ],
    });

    const calls: Array<{ input: unknown; images?: unknown }> = [];
    const fakeGateway = {
      complete: async (_profile: unknown, req: { input: unknown; images?: unknown }) => {
        calls.push(req);
        if (calls.length === 1) {
          return {
            output:
              '<!DOCTYPE html><html><body><svg viewBox="0 0 720 320" role="img"><rect width="120" height="48" /><text>Redis</text></svg></body></html>',
          };
        }
        return { output: "LOOKS_GOOD" };
      },
    };

    const refined = await generateDiagramArtifact({
      workspaceRoot: root,
      vendorRoot: vendor,
      input: {
        prompt: "Add Redis cache node",
        baseDiagramId: base.id,
      },
      gateway: fakeGateway as never,
      profile: { id: "test-profile" } as never,
      renderPreviewPng: async () => "iVBORw0KGgoAAAANSUhEUg==",
    });

    expect(calls).toHaveLength(2);
    expect(String(calls[0]?.input)).toContain("INCREMENTAL REFINE");
    expect(String(calls[0]?.input)).toContain("Add Redis between API and DB");
    expect(String(calls[0]?.input)).toContain(base.id);
    expect(calls[1]?.images).toBeDefined();
    expect(refined.html).toContain("Redis");
    expect(refined.visualType).toBe("architecture");
    expect(refined.hasNotes).toBe(true);
    expect(refined.notes?.blocks[0]?.body).toBe("Add Redis between API and DB");
    expect(refined.id).not.toBe(base.id);
    expect(refined.title).toContain("refined");
    expect(getDiagramArtifact(root, base.id)?.id).toBe(base.id);
  });

  it("keeps the sample fallback flag when refining without a live model", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-refine-fallback-"));
    roots.push(root);
    writeMinimalDiagramSkillPack(diagramSkillDir(root));

    const base = await generateDiagramArtifact({
      workspaceRoot: root,
      input: { prompt: "Initial architecture" },
      useSample: true,
    });
    const refined = await generateDiagramArtifact({
      workspaceRoot: root,
      input: {
        prompt: "Change the Local API node label",
        baseDiagramId: base.id,
      },
      useSample: true,
    });

    expect(refined.isFallbackMock).toBe(true);
    expect(refined.fallbackReason).toBe("use_sample_flag");
    expect(refined.id).not.toBe(base.id);
    expect(getDiagramArtifact(root, base.id)?.html).toContain("<svg");
  });

  it("includes named current-diagram nodes in the refine prompt", async () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-diagram-named-node-"));
    const vendor = mkdtempSync(join(tmpdir(), "projectos-diagram-vendor-named-"));
    roots.push(root, vendor);
    writeMinimalDiagramSkillPack(vendor);

    const base = await generateDiagramArtifact({
      workspaceRoot: root,
      input: { prompt: "Initial architecture" },
      useSample: true,
    });

    const calls: Array<{ input: unknown }> = [];
    const fakeGateway = {
      complete: async (_profile: unknown, req: { input: unknown }) => {
        calls.push(req);
        return {
          output:
            '<!DOCTYPE html><html><body><svg viewBox="0 0 720 320" role="img"><rect width="120" height="48" /><text>Local API</text></svg></body></html>',
        };
      },
    };

    await generateDiagramArtifact({
      workspaceRoot: root,
      vendorRoot: vendor,
      input: {
        prompt: "Rename Local API to Gateway",
        baseDiagramId: base.id,
      },
      gateway: fakeGateway as never,
      profile: { id: "test-profile" } as never,
      skipVerification: true,
    });

    expect(String(calls[0]?.input)).toContain("Named nodes from the current diagram: Local API");
    expect(String(calls[0]?.input)).toContain(`based on previous diagram id: ${base.id}`);
  });
});
