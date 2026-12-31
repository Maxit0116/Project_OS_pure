/**
 * X4-D — Isolated git worktree wrapper: create, mutate, patch export, cleanup.
 * Uses real git in a temp repo (no network / no API keys).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createIsolatedAdapterWorktree,
  createTempGitRepoForTests,
  withIsolatedWorktree,
} from "../isolated-worktree.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

describe("isolated adapter worktree", () => {
  it("creates an isolated worktree binding and cleans up on dispose", () => {
    const repo = createTempGitRepoForTests();
    disposers.push(repo.dispose);

    const handle = createIsolatedAdapterWorktree({
      workspaceRoot: repo.root,
      id: "parallel-a",
    });
    disposers.push(handle.dispose);

    expect(handle.binding.isolated).toBe(true);
    expect(handle.binding.cwd).toBe(handle.path);
    expect(handle.binding.worktreePath).toBe(handle.path);
    expect(handle.branch).toContain("parallel-a");
    expect(existsSync(handle.path)).toBe(true);
    expect(existsSync(join(handle.path, "README.md"))).toBe(true);

    // Mutate only inside the worktree — main tree stays untouched.
    writeFileSync(join(handle.path, "leaf.ts"), "export const n = 1;\n", "utf8");
    expect(existsSync(join(repo.root, "leaf.ts"))).toBe(false);

    const patch = handle.exportPatch();
    expect(patch).toMatch(/leaf\.ts/);
    expect(patch).toMatch(/\+export const n = 1/);

    handle.dispose();
    expect(existsSync(handle.path)).toBe(false);
  });

  it("withIsolatedWorktree exports a patch and always tears down", async () => {
    const repo = createTempGitRepoForTests();
    disposers.push(repo.dispose);

    const ran = await withIsolatedWorktree(
      { workspaceRoot: repo.root, id: "wrap-1" },
      async (binding) => {
        writeFileSync(
          join(binding.cwd, "edit.txt"),
          "hello from isolated run\n",
          "utf8",
        );
        return binding.cwd;
      },
    );

    expect(ran.cleanedUp).toBe(true);
    expect(ran.patch).toMatch(/edit\.txt/);
    expect(ran.patch).toMatch(/hello from isolated run/);
    expect(existsSync(ran.path)).toBe(false);
    // Main working tree never saw the edit.
    expect(existsSync(join(repo.root, "edit.txt"))).toBe(false);
    expect(readFileSync(join(repo.root, "README.md"), "utf8")).toBe("# test\n");
  });

  it("guarantees cleanup even when the runner throws", async () => {
    const repo = createTempGitRepoForTests();
    disposers.push(repo.dispose);

    let leakedPath = "";
    await expect(
      withIsolatedWorktree(
        { workspaceRoot: repo.root, id: "boom" },
        async (binding) => {
          leakedPath = binding.cwd;
          writeFileSync(join(binding.cwd, "x.ts"), "x\n", "utf8");
          throw new Error("adapter crashed");
        },
      ),
    ).rejects.toThrow(/adapter crashed/);

    expect(leakedPath).not.toBe("");
    expect(existsSync(leakedPath)).toBe(false);
  });

  it("allows two parallel worktrees without colliding on the main tree", async () => {
    const repo = createTempGitRepoForTests();
    disposers.push(repo.dispose);

    const [a, b] = await Promise.all([
      withIsolatedWorktree(
        { workspaceRoot: repo.root, id: "p-a" },
        async (binding) => {
          writeFileSync(join(binding.cwd, "a-only.ts"), "A\n", "utf8");
          return "a";
        },
      ),
      withIsolatedWorktree(
        { workspaceRoot: repo.root, id: "p-b" },
        async (binding) => {
          writeFileSync(join(binding.cwd, "b-only.ts"), "B\n", "utf8");
          return "b";
        },
      ),
    ]);

    expect(a.result).toBe("a");
    expect(b.result).toBe("b");
    expect(a.patch).toMatch(/a-only\.ts/);
    expect(b.patch).toMatch(/b-only\.ts/);
    expect(a.patch).not.toMatch(/b-only/);
    expect(b.patch).not.toMatch(/a-only/);
    expect(existsSync(join(repo.root, "a-only.ts"))).toBe(false);
    expect(existsSync(join(repo.root, "b-only.ts"))).toBe(false);
  });
});
