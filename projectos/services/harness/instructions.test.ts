import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  buildHarnessInstructions,
  discoverMultiRulesFiles,
  loadMultiRulesCompatibilityMarkdown,
  mergeMultiRulesMarkdown,
  MULTI_RULES_FILENAMES,
  type MultiRulesFile,
} from "./instructions.js";
import { loadProjectRulesMarkdown } from "./rules.js";

describe("buildHarnessInstructions (H2.C)", () => {
  it("assembles base, mode note, rules, and skills in order", () => {
    const text = buildHarnessInstructions({
      baseSystemPrompt: "You are the change agent.",
      mode: "change",
      rulesMarkdown: "Always run typecheck after edits.",
      skillBodies: [{ name: "review-change", body: "Prefer small diffs." }],
    });
    expect(text).toContain("You are the change agent.");
    expect(text).toContain("scoped edits only");
    expect(text).toContain("## Project Rules");
    expect(text).toContain("Always run typecheck after edits.");
    expect(text).toContain("## Active Skills");
    expect(text).toContain("Prefer small diffs.");
  });

  it("marks Ask as read-only", () => {
    const text = buildHarnessInstructions({
      baseSystemPrompt: "",
      mode: "ask",
    });
    expect(text).toContain("read-only");
  });

  it("places multi-rules compatibility after walked instructions", () => {
    const text = buildHarnessInstructions({
      baseSystemPrompt: "Base.",
      mode: "ask",
      rulesMarkdown: "Rule A",
      walkMarkdown: "## Walked instructions\n\nWALK",
      multiRulesMarkdown: "## Multi-rules compatibility\n\nMULTI",
    });
    expect(text.indexOf("## Multi-rules compatibility")).toBeGreaterThan(
      text.indexOf("## Walked instructions"),
    );
    expect(text.indexOf("MULTI")).toBeGreaterThan(text.indexOf("WALK"));
  });
});

describe("loadProjectRulesMarkdown", () => {
  it("loads markdown files under .projectos/rules", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-rules-"));
    const rulesDir = join(root, ".projectos", "rules");
    mkdirSync(rulesDir, { recursive: true });
    writeFileSync(join(rulesDir, "workflow.md"), "Use pnpm test.", "utf8");
    expect(loadProjectRulesMarkdown(root)).toContain("Use pnpm test.");
  });

  it("returns empty string when rules directory is missing", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-norules-"));
    expect(loadProjectRulesMarkdown(root)).toBe("");
  });
});

describe("multi-rules layered compatibility (X12-D)", () => {
  it("exposes the stable compatibility filename set", () => {
    expect([...MULTI_RULES_FILENAMES]).toEqual([
      "PROJECTOS.md",
      "AGENTS.md",
      "CLAUDE.md",
      ".cursorrules",
    ]);
  });

  it("discovers global → repo → subdirectory with deterministic priority", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-multirules-"));
    const globalDir = join(root, "global-rules");
    mkdirSync(globalDir, { recursive: true });
    mkdirSync(join(root, "src", "app"), { recursive: true });
    writeFileSync(join(globalDir, "AGENTS.md"), "## Shared\n\nglobal agents", "utf8");
    writeFileSync(join(root, "PROJECTOS.md"), "## Shared\n\nrepo projectos", "utf8");
    writeFileSync(join(root, "AGENTS.md"), "repo agents", "utf8");
    writeFileSync(join(root, ".cursorrules"), "repo cursor", "utf8");
    writeFileSync(
      join(root, "src", "AGENTS.md"),
      "## Shared\n\nnear agents",
      "utf8",
    );
    writeFileSync(join(root, "src", "CLAUDE.md"), "near claude", "utf8");

    const files = discoverMultiRulesFiles({
      workspaceRoot: root,
      selectedFilePath: "src/app/main.ts",
      globalDir,
    });

    expect(files.map((f) => f.relativePath)).toEqual([
      "global:AGENTS.md",
      "PROJECTOS.md",
      "AGENTS.md",
      ".cursorrules",
      "src/AGENTS.md",
      "src/CLAUDE.md",
    ]);
    expect(files[0]?.scope).toBe("global");
    expect(files.at(-1)?.scope).toBe("subdirectory");
  });

  it("deduplicates identical sections keeping the nearer occurrence", () => {
    const files: MultiRulesFile[] = [
      {
        scope: "global",
        filename: "AGENTS.md",
        relativePath: "global:AGENTS.md",
        absolutePath: "/g/AGENTS.md",
        body: "## Style\n\nUse tabs.\n\n## Extra\n\nGlobal only.",
        depth: 0,
      },
      {
        scope: "repo",
        filename: "PROJECTOS.md",
        relativePath: "PROJECTOS.md",
        absolutePath: "/r/PROJECTOS.md",
        body: "## Style\n\nUse tabs.",
        depth: 0,
      },
      {
        scope: "subdirectory",
        filename: "AGENTS.md",
        relativePath: "src/AGENTS.md",
        absolutePath: "/r/src/AGENTS.md",
        body: "## Style\n\nUse spaces.",
        depth: 1,
      },
    ];
    const merged = mergeMultiRulesMarkdown(files);
    expect(merged).toContain("## Multi-rules compatibility");
    // Identical "Style / Use tabs" appears in global + repo → keep nearer (repo), drop global copy.
    expect(merged.indexOf("PROJECTOS.md")).toBeLessThan(
      merged.indexOf("src/AGENTS.md"),
    );
    expect(merged).toContain("Use spaces.");
    expect(merged).toContain("Global only.");
    // The duplicated tabs section should appear only once.
    expect(merged.split("Use tabs.").length - 1).toBe(1);
  });

  it("loads and merges from disk into harness instructions", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-multirules-load-"));
    writeFileSync(join(root, "PROJECTOS.md"), "## Core\n\nPrefer pnpm.", "utf8");
    writeFileSync(join(root, "CLAUDE.md"), "## Core\n\nPrefer pnpm.", "utf8");
    const multi = loadMultiRulesCompatibilityMarkdown({
      workspaceRoot: root,
    });
    expect(multi).toContain("PROJECTOS.md");
    // Duplicate section body dropped from CLAUDE.md entirely when identical.
    expect(multi.split("Prefer pnpm.").length - 1).toBe(1);

    const assembled = buildHarnessInstructions({
      baseSystemPrompt: "You are helpful.",
      mode: "change",
      multiRulesMarkdown: multi,
    });
    expect(assembled).toContain("## Multi-rules compatibility");
    expect(assembled).toContain("Prefer pnpm.");
  });
});
