import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";

import { ProjectGraphSchema } from "../contracts/graph.js";
import { ProjectOSWorkspaceStore } from "../persistence/workspace-store.js";
import * as validateFixtures from "../validation/validate-fixtures.js";
import { ensureWorkspaceBootstrapped } from "./workspace-bootstrap.js";

describe("ensureWorkspaceBootstrapped", () => {
  it("creates core .projectos fixtures for an empty directory", () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-bootstrap-"));
    try {
      const result = ensureWorkspaceBootstrapped(root);
      expect(result.bootstrapped).toBe(true);
      expect(
        ProjectGraphSchema.parse(
          JSON.parse(readFileSync(join(root, ".projectos", "graph.json"), "utf8")),
        ).nodes.length,
      ).toBeGreaterThan(0);
      expect(existsSync(join(root, ".projectos", "prompts", "structure-scan.md"))).toBe(
        true,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("repairs invalid graph.json with a heuristic rewrite", () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-bootstrap-repair-"));
    try {
      mkdirSync(join(root, ".projectos"), { recursive: true });
      writeFileSync(join(root, ".projectos", "project.json"), "{}");
      writeFileSync(join(root, ".projectos", "graph.json"), "{ invalid");
      const result = ensureWorkspaceBootstrapped(root);
      expect(result.bootstrapped).toBe(true);
      expect(
        ProjectGraphSchema.safeParse(
          JSON.parse(readFileSync(join(root, ".projectos", "graph.json"), "utf8")),
        ).success,
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes bootstrap validation to loadWorkspace so fixtures validate once on open-fast path", () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-bootstrap-validate-once-"));
    const spy = vi.spyOn(validateFixtures, "validateWorkspaceFixtures");
    try {
      const boot = ensureWorkspaceBootstrapped(root, { validationMode: "open-fast" });
      expect(boot.validation.ok).toBe(true);
      new ProjectOSWorkspaceStore().loadWorkspace(root, {
        prevalidated: boot.validation,
        validationMode: "open-fast",
      });
      expect(spy).toHaveBeenCalledTimes(1);

      spy.mockClear();
      ensureWorkspaceBootstrapped(root, { validationMode: "open-fast" });
      new ProjectOSWorkspaceStore().loadWorkspace(root, { validationMode: "open-fast" });
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps a copy of a graph.json it has to replace, and does not overwrite that copy", () => {
    const root = mkdtempSync(join(tmpdir(), "projectos-bootstrap-backup-"));
    try {
      mkdirSync(join(root, ".projectos"), { recursive: true });
      writeFileSync(join(root, ".projectos", "project.json"), "{}");
      writeFileSync(join(root, ".projectos", "graph.json"), "{ authored: by hand");
      ensureWorkspaceBootstrapped(root);
      const backup = join(root, ".projectos", "graph.json.bak");
      expect(readFileSync(backup, "utf8")).toBe("{ authored: by hand");
      // A second repair must keep the oldest copy, not replace it.
      writeFileSync(join(root, ".projectos", "graph.json"), "{ something else");
      ensureWorkspaceBootstrapped(root);
      expect(readFileSync(backup, "utf8")).toBe("{ authored: by hand");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
