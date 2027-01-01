/**
 * Milestone X10-C (#9) — Semantic multi-worktree merge resolver.
 */

import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildMergeConflictPacket,
  mergeWorktreeBranches,
  tryAdditiveResolve,
} from "../semantic-worktree-merge.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x10c-merge-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${(result.stderr || result.stdout || "").trim()}`,
    );
  }
  return (result.stdout ?? "").trim();
}

function write(repo: string, rel: string, body: string): void {
  const abs = join(repo, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, body, "utf8");
}

function initRepo(): string {
  const root = tempRoot();
  git(root, ["init"]);
  git(root, ["config", "user.email", "x10c@test.local"]);
  git(root, ["config", "user.name", "x10c"]);
  // Default branch name portability.
  git(root, ["checkout", "-b", "main"]);
  write(root, "README.md", "# demo\n");
  write(
    root,
    "src/index.ts",
    `export { a } from "./a.js";\n`,
  );
  write(root, "src/a.ts", `export const a = 1;\n`);
  write(
    root,
    "src/math.ts",
    `export function add(x: number, y: number): number {\n  return x + y;\n}\n`,
  );
  write(
    root,
    "src/math.test.ts",
    `import { add } from "./math.js";\n\ntest("add", () => {\n  expect(add(1, 2)).toBe(3);\n});\n`,
  );
  git(root, ["add", "-A"]);
  git(root, ["commit", "-m", "init"]);
  return root;
}

describe("X10-C tryAdditiveResolve (unit)", () => {
  it("unions barrel index.ts exports deterministically", () => {
    const base = `export { a } from "./a.js";\n`;
    const left = `export { a } from "./a.js";\nexport { b } from "./b.js";\n`;
    const right = `export { a } from "./a.js";\nexport { c } from "./c.js";\n`;
    const resolved = tryAdditiveResolve("src/index.ts", base, [
      { branch: "wt/left", content: left },
      { branch: "wt/right", content: right },
    ]);
    expect(resolved?.kind).toBe("barrel_exports");
    expect(resolved?.content).toContain(`export { a } from "./a.js";`);
    expect(resolved?.content).toContain(`export { b } from "./b.js";`);
    expect(resolved?.content).toContain(`export { c } from "./c.js";`);
  });

  it("unions import blocks when bodies match", () => {
    const base = `import { a } from "./a.js";\n\nexport const x = a;\n`;
    const left = `import { a } from "./a.js";\nimport { b } from "./b.js";\n\nexport const x = a;\n`;
    const right = `import { a } from "./a.js";\nimport { c } from "./c.js";\n\nexport const x = a;\n`;
    const resolved = tryAdditiveResolve("src/util.ts", base, [
      { branch: "a", content: left },
      { branch: "b", content: right },
    ]);
    expect(resolved?.kind).toBe("import_block");
    expect(resolved?.content).toContain(`import { b } from "./b.js";`);
    expect(resolved?.content).toContain(`import { c } from "./c.js";`);
    expect(resolved?.content).toContain(`export const x = a;`);
  });

  it("aborts overlapping function bodies into MergeConflictPacket", () => {
    const base = `export function add(x: number, y: number): number {\n  return x + y;\n}\n`;
    const left = `export function add(x: number, y: number): number {\n  return x + y + 1;\n}\n`;
    const right = `export function add(x: number, y: number): number {\n  return x + y + 2;\n}\n`;
    const resolved = tryAdditiveResolve("src/math.ts", base, [
      { branch: "left", content: left },
      { branch: "right", content: right },
    ]);
    expect(resolved).toBeNull();
    const packet = buildMergeConflictPacket({
      path: "src/math.ts",
      base,
      versions: [
        { branch: "left", content: left },
        { branch: "right", content: right },
      ],
    });
    expect(packet.reason).toBe("overlapping_function_body");
    expect(packet.symbol).toBe("add");
    expect(packet.hunks.length).toBeGreaterThanOrEqual(2);
    expect(packet.hunks.some((h) => h.content.includes("+ 1"))).toBe(true);
    expect(packet.hunks.some((h) => h.content.includes("+ 2"))).toBe(true);
  });
});

describe("X10-C mergeWorktreeBranches (real git worktrees)", () => {
  it("clean fast-merges non-overlapping worktree file edits", () => {
    const repo = initRepo();

    const wtB = join(repo, ".wt", "feature_b");
    const wtC = join(repo, ".wt", "feature_c");
    git(repo, ["worktree", "add", "-b", "feature/b", wtB, "main"]);
    git(repo, ["worktree", "add", "-b", "feature/c", wtC, "main"]);

    write(wtB, "src/b.ts", `export const b = 2;\n`);
    git(wtB, ["add", "-A"]);
    git(wtB, ["commit", "-m", "add b"]);

    write(wtC, "src/c.ts", `export const c = 3;\n`);
    git(wtC, ["add", "-A"]);
    git(wtC, ["commit", "-m", "add c"]);

    const result = mergeWorktreeBranches({
      repoRoot: repo,
      baseBranch: "main",
      branches: ["feature/b", "feature/c"],
    });

    expect(result.status).toBe("merged");
    expect(result.mergedBranches).toEqual(["feature/b", "feature/c"]);
    expect(result.conflictPackets).toEqual([]);
    expect(result.mergeCommitSha).toMatch(/^[a-f0-9]{40}$/);
    expect(readFileSync(join(repo, "src/b.ts"), "utf8")).toContain("export const b");
    expect(readFileSync(join(repo, "src/c.ts"), "utf8")).toContain("export const c");
    expect(result.cleanMergedFiles).toEqual(
      expect.arrayContaining(["src/b.ts", "src/c.ts"]),
    );
  });

  it("auto-merges barrel index.ts additive export conflicts", () => {
    const repo = initRepo();

    const wtB = join(repo, ".wt", "barrel_b");
    const wtC = join(repo, ".wt", "barrel_c");
    git(repo, ["worktree", "add", "-b", "feature/barrel-b", wtB, "main"]);
    git(repo, ["worktree", "add", "-b", "feature/barrel-c", wtC, "main"]);

    write(wtB, "src/b.ts", `export const b = 2;\n`);
    write(
      wtB,
      "src/index.ts",
      `export { a } from "./a.js";\nexport { b } from "./b.js";\n`,
    );
    git(wtB, ["add", "-A"]);
    git(wtB, ["commit", "-m", "export b"]);

    write(wtC, "src/c.ts", `export const c = 3;\n`);
    write(
      wtC,
      "src/index.ts",
      `export { a } from "./a.js";\nexport { c } from "./c.js";\n`,
    );
    git(wtC, ["add", "-A"]);
    git(wtC, ["commit", "-m", "export c"]);

    const result = mergeWorktreeBranches({
      repoRoot: repo,
      baseBranch: "main",
      branches: ["feature/barrel-b", "feature/barrel-c"],
    });

    expect(result.status).toBe("merged");
    expect(result.autoResolvedFiles).toContain("src/index.ts");
    expect(result.conflictPackets).toEqual([]);
    const index = readFileSync(join(repo, "src/index.ts"), "utf8");
    expect(index).toContain(`export { a } from "./a.js";`);
    expect(index).toContain(`export { b } from "./b.js";`);
    expect(index).toContain(`export { c } from "./c.js";`);
  });

  it("aborts cleanly with MergeConflictPacket on overlapping function bodies", () => {
    const repo = initRepo();

    const wtLeft = join(repo, ".wt", "body_left");
    const wtRight = join(repo, ".wt", "body_right");
    git(repo, ["worktree", "add", "-b", "feature/body-left", wtLeft, "main"]);
    git(repo, ["worktree", "add", "-b", "feature/body-right", wtRight, "main"]);

    write(
      wtLeft,
      "src/math.ts",
      `export function add(x: number, y: number): number {\n  return x + y + 10;\n}\n`,
    );
    git(wtLeft, ["add", "-A"]);
    git(wtLeft, ["commit", "-m", "add+10"]);

    write(
      wtRight,
      "src/math.ts",
      `export function add(x: number, y: number): number {\n  return x + y + 20;\n}\n`,
    );
    git(wtRight, ["add", "-A"]);
    git(wtRight, ["commit", "-m", "add+20"]);

    const headBefore = git(repo, ["rev-parse", "HEAD"]);

    const result = mergeWorktreeBranches({
      repoRoot: repo,
      baseBranch: "main",
      branches: ["feature/body-left", "feature/body-right"],
    });

    expect(result.status).toBe("aborted_conflict");
    expect(result.mergedBranches).toEqual([]);
    expect(result.conflictPackets.length).toBeGreaterThanOrEqual(1);
    const packet = result.conflictPackets.find((p) => p.path === "src/math.ts");
    expect(packet).toBeTruthy();
    expect(packet!.reason).toBe("overlapping_function_body");
    expect(packet!.symbol).toBe("add");
    expect(packet!.hunks.some((h) => h.content.includes("+ 10"))).toBe(true);
    expect(packet!.hunks.some((h) => h.content.includes("+ 20"))).toBe(true);
    // Base branch untouched.
    expect(git(repo, ["rev-parse", "HEAD"])).toBe(headBefore);
    expect(readFileSync(join(repo, "src/math.ts"), "utf8")).toContain(
      "return x + y;",
    );
  });
});
