import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import {
  captureGitSnapshot,
  diffSinceSnapshot,
  discardGitSnapshot,
  listGitSnapshots,
  rollbackToSnapshot,
} from "./git-snapshot.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function run(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "git failed");
  }
  return (result.stdout ?? "").trim();
}

function fingerprintIndex(root: string): string {
  const gitDir = run(root, ["rev-parse", "--git-dir"]);
  const indexPath = join(root, gitDir, "index");
  if (!existsSync(indexPath)) return "missing";
  return createHash("sha256").update(readFileSync(indexPath)).digest("hex");
}

function initRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-snap-"));
  roots.push(root);
  run(root, ["init"]);
  run(root, ["config", "user.email", "test@example.com"]);
  run(root, ["config", "user.name", "Test"]);
  writeFileSync(join(root, "README.md"), "hello\n", "utf8");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/app.ts"), "export const n = 1;\n", "utf8");
  run(root, ["add", "."]);
  run(root, ["commit", "-m", "init"]);
  return root;
}

describe("git-snapshot (AG-11)", () => {
  it("captures without disturbing HEAD or the real index", () => {
    const root = initRepo();
    const headBefore = run(root, ["rev-parse", "HEAD"]);
    const indexBefore = fingerprintIndex(root);

    writeFileSync(join(root, "src/app.ts"), "export const n = 2;\n", "utf8");
    writeFileSync(join(root, "untracked.txt"), "new\n", "utf8");

    const snap = captureGitSnapshot(root, { id: "run1", message: "before mutate" });
    expect(snap.id).toBe("run1");
    expect(snap.headAtCapture).toBe(headBefore);
    expect(run(root, ["rev-parse", "HEAD"])).toBe(headBefore);
    expect(fingerprintIndex(root)).toBe(indexBefore);
    expect(listGitSnapshots(root).map((item) => item.id)).toEqual(["run1"]);
  });

  it("rolls back destructive edits + untracked files 100% cleanly", () => {
    const root = initRepo();
    const headBefore = run(root, ["rev-parse", "HEAD"]);
    const indexBefore = fingerprintIndex(root);
    const readmeBefore = readFileSync(join(root, "README.md"), "utf8");

    const snap = captureGitSnapshot(root, { id: "pre-run" });

    // Destructive agent mutations: edit tracked, delete tracked, add untracked, nest dirs.
    writeFileSync(join(root, "src/app.ts"), "export const n = 999;\n", "utf8");
    writeFileSync(join(root, "README.md"), "sabotaged\n", "utf8");
    rmSync(join(root, "src/app.ts"));
    mkdirSync(join(root, "tmp", "nested"), { recursive: true });
    writeFileSync(join(root, "tmp/nested/junk.txt"), "junk\n", "utf8");
    writeFileSync(join(root, "created-after.txt"), "after\n", "utf8");

    const dirty = diffSinceSnapshot(root, "pre-run");
    expect(dirty.clean).toBe(false);
    expect(dirty.changedFiles.length).toBeGreaterThan(0);

    const result = rollbackToSnapshot(root, "pre-run");
    expect(result.headUnchanged).toBe(true);
    expect(result.indexUnchanged).toBe(true);
    expect(run(root, ["rev-parse", "HEAD"])).toBe(headBefore);
    expect(fingerprintIndex(root)).toBe(indexBefore);

    expect(readFileSync(join(root, "README.md"), "utf8")).toBe(readmeBefore);
    expect(readFileSync(join(root, "src/app.ts"), "utf8")).toBe(
      "export const n = 1;\n",
    );
    expect(existsSync(join(root, "created-after.txt"))).toBe(false);
    expect(existsSync(join(root, "tmp/nested/junk.txt"))).toBe(false);

    expect(diffSinceSnapshot(root, "pre-run").clean).toBe(true);
    expect(snap.commitSha).toMatch(/^[0-9a-f]{40}$/u);
  });

  it("diffSinceSnapshot reports added/deleted/changed files", () => {
    const root = initRepo();
    captureGitSnapshot(root, { id: "base" });

    writeFileSync(join(root, "src/app.ts"), "export const n = 3;\n", "utf8");
    writeFileSync(join(root, "new-file.ts"), "x\n", "utf8");
    rmSync(join(root, "README.md"));

    const diff = diffSinceSnapshot(root, "base");
    expect(diff.changedFiles).toEqual(
      expect.arrayContaining(["src/app.ts", "new-file.ts", "README.md"]),
    );
    expect(diff.addedFiles).toContain("new-file.ts");
    expect(diff.deletedFiles).toContain("README.md");
    expect(diff.patch).toContain("src/app.ts");
  });

  it("discardGitSnapshot removes metadata without changing the worktree", () => {
    const root = initRepo();
    captureGitSnapshot(root, { id: "temp" });
    writeFileSync(join(root, "keep.txt"), "keep\n", "utf8");
    discardGitSnapshot(root, "temp");
    expect(listGitSnapshots(root)).toEqual([]);
    expect(readFileSync(join(root, "keep.txt"), "utf8")).toBe("keep\n");
  });
});
