import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  applyHunksToText,
  applyWorkspacePatch,
  SMALL_FILE_FULL_WRITE_BYTES,
} from "./patch-editor.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-patch-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

describe("applyHunksToText", () => {
  it("applies a unique str_replace", () => {
    const result = applyHunksToText("const x = 1;\n", [
      { oldText: "const x = 1;", newText: "const x = 2;" },
    ]);
    expect(result).toEqual({ ok: true, next: "const x = 2;\n" });
  });

  it("rejects ambiguous replacements without replaceAll", () => {
    const result = applyHunksToText("aa aa", [
      { oldText: "aa", newText: "bb" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/matched 2 times/u);
      expect(result.error).toMatch(/match at line/u);
    }
  });

  it("includes line-context when oldText is missing", () => {
    const result = applyHunksToText("const alpha = 1;\nconst beta = 2;\n", [
      { oldText: "const gamma = 3;", newText: "const gamma = 4;" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/oldText not found/u);
      expect(result.error).toMatch(/line/u);
    }
  });

  it("supports replaceAll", () => {
    const result = applyHunksToText("aa aa", [
      { oldText: "aa", newText: "bb", replaceAll: true },
    ]);
    expect(result).toEqual({ ok: true, next: "bb bb" });
  });
});

describe("applyWorkspacePatch", () => {
  it("writes a new small file atomically with backup", async () => {
    const root = tempWorkspace();
    const result = await applyWorkspacePatch({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_create",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      path: "src/new.ts",
      contents: "export const ok = true;\n",
    });
    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "src/new.ts"), "utf8")).toBe(
      "export const ok = true;\n",
    );
    expect(result.fileDiff?.backupId).toBeTruthy();
  });

  it("applies targeted hunks and refuses full write for large files", async () => {
    const root = tempWorkspace();
    const large = `${"x".repeat(SMALL_FILE_FULL_WRITE_BYTES + 10)}\nconst value = 1;\n`;
    writeFileSync(join(root, "src/large.ts"), large, "utf8");

    const refused = await applyWorkspacePatch({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_full",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      path: "src/large.ts",
      contents: "nope\n",
    });
    expect(refused.ok).toBe(false);
    expect(refused.content).toMatch(/Full-file write refused/u);

    const patched = await applyWorkspacePatch({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_hunk",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      path: "src/large.ts",
      hunks: [{ oldText: "const value = 1;", newText: "const value = 2;" }],
    });
    expect(patched.ok).toBe(true);
    expect(readFileSync(join(root, "src/large.ts"), "utf8")).toContain(
      "const value = 2;",
    );
  });

  it("rejects path traversal", async () => {
    const root = tempWorkspace();
    const result = await applyWorkspacePatch({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_escape",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      path: "../outside.ts",
      contents: "hack\n",
    });
    expect(result.ok).toBe(false);
    expect(result.content).toMatch(/contained workspace-relative path/u);
  });

  it("does not mutate the file when uniqueness check fails", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/dup.ts"), "foo\nfoo\n", "utf8");
    const result = await applyWorkspacePatch({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_dup",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      path: "src/dup.ts",
      hunks: [{ oldText: "foo", newText: "bar" }],
    });
    expect(result.ok).toBe(false);
    expect(readFileSync(join(root, "src/dup.ts"), "utf8")).toBe("foo\nfoo\n");
  });
});
