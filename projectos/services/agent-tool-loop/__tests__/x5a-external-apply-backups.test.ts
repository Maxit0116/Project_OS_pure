/**
 * X5-A Fix 2 — Clean workspace backups.
 *
 * `.projectos/apply-backups` must live outside the target git working tree
 * (symlink into os.tmpdir()/projectos-apply-backups/<hash>/) so changedPaths
 * never inflate with backup UUIDs.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import {
  ensureExternalAgentScratch,
  resolveExternalScratchRoot,
} from "../scratch-root.js";
import { applyWorkspacePatch } from "../patch-editor.js";
import { listPorcelainPaths } from "../tools/bash.js";

const roots: string[] = [];
const externals: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
  for (const ext of externals.splice(0)) {
    try {
      rmSync(ext, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempGitWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x5a-backup-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x5a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x5a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

describe("X5-A ensureExternalAgentScratch", () => {
  it("symlinks apply-backups outside the workspace", () => {
    const root = tempGitWorkspace();
    const external = resolveExternalScratchRoot(root);
    externals.push(external);
    const result = ensureExternalAgentScratch({ workspaceRoot: root });
    expect(result.applyBackupsDir).toBe(join(external, "apply-backups"));
    const link = join(root, ".projectos", "apply-backups");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(realpathSync(link)).toBe(realpathSync(result.applyBackupsDir));
  });

  it("migrates an existing in-tree apply-backups directory", () => {
    const root = tempGitWorkspace();
    const external = resolveExternalScratchRoot(root);
    externals.push(external);
    const inTree = join(root, ".projectos", "apply-backups", "old-id");
    mkdirSync(inTree, { recursive: true });
    writeFileSync(join(inTree, "manifest.json"), "{}\n", "utf8");
    ensureExternalAgentScratch({ workspaceRoot: root });
    const link = join(root, ".projectos", "apply-backups");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(
      existsSync(join(external, "apply-backups", "old-id", "manifest.json")),
    ).toBe(true);
  });
});

describe("X5-A apply-backups stay out of git porcelain", () => {
  it("does not list apply-backup files in porcelain after an edit", async () => {
    const root = tempGitWorkspace();
    const external = resolveExternalScratchRoot(root);
    externals.push(external);
    ensureExternalAgentScratch({ workspaceRoot: root });

    const projectOSRoot = join(root, ".projectos");
    const result = await applyWorkspacePatch({
      workspaceRoot: root,
      projectOSRoot,
      projectId: "proj",
      runId: "run_x5a_backup",
      nodeId: "node",
      path: "src/a.ts",
      hunks: [{ oldText: "export const a = 1;", newText: "export const a = 2;" }],
    });
    expect(result.ok).toBe(true);
    expect(result.fileDiff?.backupId).toBeTruthy();
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 2");

    const backupId = result.fileDiff!.backupId!;
    expect(
      existsSync(join(external, "apply-backups", backupId, "manifest.json")),
    ).toBe(true);

    const porcelain = listPorcelainPaths(root);
    expect(porcelain.some((p) => p.includes("apply-backups"))).toBe(false);
    expect(porcelain).toContain("src/a.ts");

    const link = join(root, ".projectos", "apply-backups");
    expect(readlinkSync(link).includes("projectos-apply-backups")).toBe(true);
  });
});
