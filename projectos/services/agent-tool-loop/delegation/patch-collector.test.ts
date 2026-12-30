import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import {
  cleanupWorktree,
  createIsolatedWorktree,
} from "../sandbox/worktree-manager.js";
import {
  collectChildPatch,
  detectFileOverlapConflicts,
} from "./patch-collector.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function runGit(cwd: string, args: string[]): void {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "git failed");
  }
}

function initRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-patch-"));
  roots.push(root);
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "test@example.com"]);
  runGit(root, ["config", "user.name", "Test"]);
  mkdirSync(join(root, "src/module-a"), { recursive: true });
  writeFileSync(join(root, "src/module-a/index.ts"), "export const a = 1;\n", "utf8");
  runGit(root, ["add", "."]);
  runGit(root, ["commit", "-m", "init"]);
  return root;
}

describe("patch-collector", () => {
  it("collects owned-path unified diffs from a coding worktree", () => {
    const root = initRepo();
    const sandbox = createIsolatedWorktree(root, {
      id: "patch-a",
      ownedPaths: ["src/module-a"],
    });
    writeFileSync(
      join(sandbox.path, "src/module-a/index.ts"),
      "export const a = 7;\n",
      "utf8",
    );

    const collected = collectChildPatch(root, sandbox);
    expect(collected.changedFiles).toEqual(["src/module-a/index.ts"]);
    expect(collected.unownedChanges).toEqual([]);
    expect(collected.patch).toContain("export const a = 7;");

    cleanupWorktree(root, sandbox.id);
  });

  it("returns empty conflict set when sibling file lists are disjoint", () => {
    expect(
      detectFileOverlapConflicts([
        { id: "a", changedFiles: ["src/a.ts"] },
        { id: "b", changedFiles: ["src/b.ts"] },
      ]),
    ).toEqual({ conflictFiles: [], conflictingTaskIds: [] });
  });
});
