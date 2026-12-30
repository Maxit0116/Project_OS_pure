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
  adaptReplacementIndentation,
  applyHunksToText,
  applyWorkspacePatch,
  findClosestPatchCandidates,
  locatePatchMatches,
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

describe("applyHunksToText — Tier 1 exact", () => {
  it("applies a unique str_replace", () => {
    const result = applyHunksToText("const x = 1;\n", [
      { oldText: "const x = 1;", newText: "const x = 2;" },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.next).toBe("const x = 2;\n");
      expect(result.matchMode).toBe("exact");
      expect(result.matchTiers).toEqual(["exact"]);
      expect(result.diffPreview).toMatch(/const x = 2;/u);
    }
  });

  it("rejects ambiguous replacements without replaceAll", () => {
    const result = applyHunksToText("aa aa", [
      { oldText: "aa", newText: "bb" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/edit_mismatch/u);
      expect(result.error).toMatch(/matched 2 times/u);
      expect(result.error).toMatch(/at lines 1, 1/u);
      expect(result.mismatch?.reason).toBe("ambiguous");
      expect(result.mismatch?.matchLines.length).toBe(2);
    }
  });

  it("includes closest candidate lines when oldText is missing", () => {
    const result = applyHunksToText("const alpha = 1;\nconst beta = 2;\n", [
      { oldText: "const gamma = 3;", newText: "const gamma = 4;" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/edit_mismatch/u);
      expect(result.error).toMatch(/oldText not found/u);
      expect(result.error).toMatch(/closest candidate/u);
      expect(result.error).toMatch(/L\d+:/u);
      expect(result.error).toMatch(/const alpha = 1;/u);
      expect(result.mismatch?.closestWindows.length).toBeGreaterThan(0);
    }
  });

  it("supports replaceAll", () => {
    const result = applyHunksToText("aa aa", [
      { oldText: "aa", newText: "bb", replaceAll: true },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.next).toBe("bb bb");
      expect(result.matchMode).toBe("exact");
    }
  });
});

describe("applyHunksToText — Tier 2 whitespace / indent", () => {
  it("matches despite trailing whitespace drift (unique)", () => {
    const file = "function add(a, b) {\n  return a + b;  \n}\n";
    const result = applyHunksToText(file, [
      {
        oldText: "function add(a, b) {\n  return a + b;\n}",
        newText: "function add(a, b) {\n  return a + b + 0;\n}",
      },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.next).toContain("return a + b + 0;");
      expect(result.matchMode).toBe("fuzzy-indent");
      expect(result.diffPreview).toContain("return a + b + 0;");
    }
    expect(locatePatchMatches(file, "function add(a, b) {\n  return a + b;\n}").tier).toBe(
      "line_trimmed",
    );
  });

  it("matches despite CRLF vs LF drift", () => {
    const file = "const x = 1;\r\nconst y = 2;\r\n";
    const result = applyHunksToText(file, [
      { oldText: "const x = 1;\nconst y = 2;", newText: "const x = 9;\nconst y = 2;" },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.next).toContain("const x = 9;");
      // Preserve original CRLF style.
      expect(result.next).toContain("\r\n");
    }
  });

  it("matches indent-normalized unique block and preserves target indent", () => {
    const file = [
      "export function run() {",
      "    const value = 1;",
      "    return value;",
      "}",
      "",
    ].join("\n");
    // LLM search block uses 2-space indent; file uses 4-space.
    const result = applyHunksToText(file, [
      {
        oldText: "  const value = 1;\n  return value;",
        newText: "  const value = 2;\n  return value;",
      },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.next).toContain("    const value = 2;");
      expect(result.next).toContain("    return value;");
      // Must keep the file's 4-space indent (not the needle's 2-space indent).
      expect(result.next).toMatch(/^    const value = 2;$/mu);
      expect(result.next).not.toMatch(/^  const value = 2;$/mu);
      expect(result.matchMode).toBe("fuzzy-indent");
      expect(result.matchTiers).toEqual(["indent_normalized"]);
    }
    expect(
      locatePatchMatches(file, "  const value = 1;\n  return value;").tier,
    ).toBe("indent_normalized");
  });

  it("never silently edits when indent-normalized match is ambiguous", () => {
    const file = [
      "function a() {",
      "  return 1;",
      "}",
      "function b() {",
      "  return 1;",
      "}",
      "",
    ].join("\n");
    const result = applyHunksToText(file, [
      // Trimmed form matches both `return 1;` lines.
      { oldText: "return 1;", newText: "return 2;" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/edit_mismatch/u);
      expect(result.error).toMatch(/matched 2 times/u);
      expect(result.mismatch?.reason).toBe("ambiguous");
      expect(result.mismatch?.matchLines).toEqual([2, 5]);
    }
    // File text unchanged by pure function (caller must not write on failure).
    expect(file).toContain("return 1;");
    expect(file).not.toContain("return 2;");
  });

  it("adaptReplacementIndentation rebases needle indent onto matched indent", () => {
    const adapted = adaptReplacementIndentation(
      "    const value = 1;",
      "  const value = 1;",
      "  const value = 2;",
    );
    expect(adapted).toBe("    const value = 2;");
  });
});

describe("applyHunksToText — Tier 3 structured failure", () => {
  it("returns closest candidate line range with exact file lines", () => {
    const file = [
      "export function greet(name) {",
      "  const prefix = 'hi';",
      "  return prefix + name;",
      "}",
      "",
    ].join("\n");
    const result = applyHunksToText(file, [
      {
        oldText: "  const prefix = 'hello';\n  return prefix + name;",
        newText: "  const prefix = 'hey';\n  return prefix + name;",
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/edit_mismatch/u);
      expect(result.error).toMatch(/closest candidate #1/u);
      expect(result.error).toMatch(/L\d+-L\d+/u);
      expect(result.error).toMatch(/L2:/u);
      expect(result.error).toMatch(/const prefix = 'hi';/u);
      expect(result.error).toMatch(/return prefix \+ name;/u);
      expect(result.mismatch?.closestWindows.length).toBeGreaterThan(0);
      const top = result.mismatch!.closestWindows[0]!;
      expect(top.endLine - top.startLine + 1).toBeGreaterThanOrEqual(5);
      expect(top.endLine - top.startLine + 1).toBeLessThanOrEqual(8);
    }
  });

  it("findClosestPatchCandidates ranks similar windows", () => {
    const closest = findClosestPatchCandidates(
      "alpha\nbravo\ncharlie\ndelta\necho\nfoxtrot\n",
      "bravo\ncharli",
      2,
    );
    expect(closest.length).toBeGreaterThan(0);
    expect(closest[0]?.startLine).toBeLessThanOrEqual(2);
    expect(closest[0]!.endLine - closest[0]!.startLine + 1).toBeGreaterThanOrEqual(
      5,
    );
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

  it("applies Tier-2 trailing-ws match via workspace patch", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/ws.js"),
      "export function add(a, b) {\n  return a + b;   \n}\n",
      "utf8",
    );
    const result = await applyWorkspacePatch({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_ws",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      path: "src/ws.js",
      hunks: [
        {
          oldText: "export function add(a, b) {\n  return a + b;\n}",
          newText: "export function add(a, b) {\n  return a + b + 0;\n}",
        },
      ],
    });
    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "src/ws.js"), "utf8")).toContain(
      "return a + b + 0;",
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
    expect(result.content).toMatch(/edit_mismatch/u);
    expect(readFileSync(join(root, "src/dup.ts"), "utf8")).toBe("foo\nfoo\n");
  });
});
