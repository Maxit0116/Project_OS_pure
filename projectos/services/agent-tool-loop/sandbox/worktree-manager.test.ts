import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import {
  assertPathOwned,
  cleanupWorktree,
  createIsolatedWorktree,
  detectWorktreeConflicts,
  listIsolatedWorktrees,
  mergeWorktreeBack,
  pruneWorktrees,
  WorktreeManagerError,
} from "./worktree-manager.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function run(cwd: string, args: string[]): void {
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
  const root = mkdtempSync(join(tmpdir(), "atl-wt-"));
  roots.push(root);
  run(root, ["init"]);
  run(root, ["config", "user.email", "test@example.com"]);
  run(root, ["config", "user.name", "Test"]);
  mkdirSync(join(root, "src/module-a"), { recursive: true });
  mkdirSync(join(root, "src/module-b"), { recursive: true });
  writeFileSync(join(root, "src/module-a/index.ts"), "export const a = 1;\n", "utf8");
  writeFileSync(join(root, "src/module-b/index.ts"), "export const b = 1;\n", "utf8");
  writeFileSync(join(root, "README.md"), "root\n", "utf8");
  run(root, ["add", "."]);
  run(root, ["commit", "-m", "init"]);
  return root;
}

describe("worktree-manager (AG-09)", () => {
  it("creates dual parallel worktrees with non-overlapping ownership and merges cleanly", () => {
    const root = initRepo();

    const wtA = createIsolatedWorktree(root, {
      id: "agent-a",
      ownedPaths: ["src/module-a"],
    });
    const wtB = createIsolatedWorktree(root, {
      id: "agent-b",
      ownedPaths: ["src/module-b"],
    });

    expect(wtA.status).toBe("active");
    expect(wtB.status).toBe("active");
    expect(existsSync(wtA.path)).toBe(true);
    expect(existsSync(wtB.path)).toBe(true);

    expect(() => assertPathOwned(wtA, "src/module-b/index.ts")).toThrow(
      /ownership_violation|outside ownership/u,
    );
    expect(assertPathOwned(wtA, "src/module-a/index.ts")).toBe(
      "src/module-a/index.ts",
    );

    writeFileSync(
      join(wtA.path, "src/module-a/index.ts"),
      "export const a = 42;\n",
      "utf8",
    );
    writeFileSync(
      join(wtB.path, "src/module-b/index.ts"),
      "export const b = 99;\n",
      "utf8",
    );

    const mergeA = mergeWorktreeBack(root, "agent-a");
    expect(mergeA.ok).toBe(true);
    expect(mergeA.mergedFiles).toContain("src/module-a/index.ts");
    expect(readFileSync(join(root, "src/module-a/index.ts"), "utf8")).toBe(
      "export const a = 42;\n",
    );
    // module-b untouched until its merge
    expect(readFileSync(join(root, "src/module-b/index.ts"), "utf8")).toBe(
      "export const b = 1;\n",
    );

    const mergeB = mergeWorktreeBack(root, "agent-b");
    expect(mergeB.ok).toBe(true);
    expect(readFileSync(join(root, "src/module-b/index.ts"), "utf8")).toBe(
      "export const b = 99;\n",
    );

    const removedA = cleanupWorktree(root, "agent-a", { deleteBranch: true });
    const removedB = cleanupWorktree(root, "agent-b", { deleteBranch: true });
    expect(removedA.status).toBe("removed");
    expect(removedB.status).toBe("removed");
    expect(existsSync(wtA.path)).toBe(false);
    expect(existsSync(wtB.path)).toBe(false);
  });

  it("rejects overlapping ownership boundaries", () => {
    const root = initRepo();
    createIsolatedWorktree(root, {
      id: "owner-a",
      ownedPaths: ["src/module-a"],
    });
    expect(() =>
      createIsolatedWorktree(root, {
        id: "owner-overlap",
        ownedPaths: ["src/module-a/util.ts"],
      }),
    ).toThrow(WorktreeManagerError);

    cleanupWorktree(root, "owner-a", { deleteBranch: true });
  });

  it("detects merge conflicts when main and sandbox both edit the same owned file", () => {
    const root = initRepo();
    const wt = createIsolatedWorktree(root, {
      id: "conflict-me",
      ownedPaths: ["src/module-a"],
    });

    writeFileSync(
      join(wt.path, "src/module-a/index.ts"),
      "export const a = 'sandbox';\n",
      "utf8",
    );

    // Divergent edit on main after the worktree was created.
    writeFileSync(
      join(root, "src/module-a/index.ts"),
      "export const a = 'main';\n",
      "utf8",
    );
    run(root, ["add", "src/module-a/index.ts"]);
    run(root, ["commit", "-m", "main diverged"]);

    const conflicts = detectWorktreeConflicts(root, "conflict-me");
    expect(conflicts).toContain("src/module-a/index.ts");

    const merge = mergeWorktreeBack(root, "conflict-me");
    expect(merge.ok).toBe(false);
    expect(merge.conflictFiles).toContain("src/module-a/index.ts");
    expect(merge.sandbox.status).toBe("conflicted");
    // Main content preserved on conflict.
    expect(readFileSync(join(root, "src/module-a/index.ts"), "utf8")).toBe(
      "export const a = 'main';\n",
    );

    cleanupWorktree(root, "conflict-me", { deleteBranch: true });
  });

  it("pruneWorktrees marks missing checkouts as removed", () => {
    const root = initRepo();
    const wt = createIsolatedWorktree(root, {
      id: "prune-me",
      ownedPaths: ["src/module-b"],
    });
    rmSync(wt.path, { recursive: true, force: true });
    const pruned = pruneWorktrees(root);
    const record = pruned.find((item) => item.id === "prune-me");
    expect(record?.status).toBe("removed");
    expect(listIsolatedWorktrees(root).some((item) => item.id === "prune-me")).toBe(
      true,
    );
  });
});
