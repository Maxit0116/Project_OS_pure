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

import { writeCapabilityContext } from "../harness/tool-policy.js";
import { createBuiltinTools } from "./builtins.js";
import {
  editFilePatchTool,
  resolveEditFilePatchHunks,
} from "./tools/patch-edit.js";
import type { AgentToolExecutionContext } from "./types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-patch-edit-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj_test",
    runId: `run_${Math.random().toString(16).slice(2)}`,
    nodeId: "node_1",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src"],
      }),
      allowedReadPaths: ["src"],
    },
    permissionRules: [],
  };
}

describe("resolveEditFilePatchHunks", () => {
  it("accepts single-hunk old_string/new_string", () => {
    const resolved = resolveEditFilePatchHunks({
      old_string: "a",
      new_string: "b",
      replace_all: true,
    });
    expect(resolved).toEqual({
      ok: true,
      hunks: [{ old_string: "a", new_string: "b", replace_all: true }],
    });
  });

  it("accepts multi-hunk arrays", () => {
    const resolved = resolveEditFilePatchHunks({
      hunks: [
        { old_string: "a", new_string: "b" },
        { old_string: "c", new_string: "d", replace_all: true },
      ],
    });
    expect(resolved.ok).toBe(true);
    if (resolved.ok) expect(resolved.hunks).toHaveLength(2);
  });

  it("rejects mixing top-level and hunks", () => {
    const resolved = resolveEditFilePatchHunks({
      old_string: "a",
      new_string: "b",
      hunks: [{ old_string: "c", new_string: "d" }],
    });
    expect(resolved.ok).toBe(false);
  });
});

describe("edit_file_patch tool", () => {
  it("is registered in the default builtin set", () => {
    const names = createBuiltinTools().map((tool) => tool.name);
    expect(names).toContain("edit_file_patch");
    expect(names).toContain("run_diagnostics");
    expect(names).toContain("lsp_definition");
    expect(names).toContain("lsp_references");
    expect(names).toContain("lsp_diagnostics");
  });

  it("applies multi-hunk Search/Replace edits and returns a unified diff", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/multi.ts"),
      "const a = 1;\nconst b = 2;\nconst c = 3;\n",
      "utf8",
    );

    const result = await editFilePatchTool.execute(
      {
        path: "src/multi.ts",
        hunks: [
          { old_string: "const a = 1;", new_string: "const a = 10;" },
          { old_string: "const c = 3;", new_string: "const c = 30;" },
        ],
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.isError).not.toBe(true);
    expect(readFileSync(join(root, "src/multi.ts"), "utf8")).toBe(
      "const a = 10;\nconst b = 2;\nconst c = 30;\n",
    );
    expect(result.fileDiffs?.[0]?.diff).toMatch(/const a = 10/u);
    expect(result.content).toMatch(/unifiedDiff/u);
  });

  it("edits a large file (>1000 lines) with precision without rewriting the whole file", async () => {
    const root = tempWorkspace();
    const lines: string[] = [];
    for (let i = 1; i <= 1200; i += 1) {
      lines.push(`export const line_${i} = ${i};`);
    }
    lines[599] = "export const TARGET = 'before';";
    writeFileSync(join(root, "src/large.ts"), `${lines.join("\n")}\n`, "utf8");

    const result = await editFilePatchTool.execute(
      {
        path: "src/large.ts",
        old_string: "export const TARGET = 'before';",
        new_string: "export const TARGET = 'after';",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    const after = readFileSync(join(root, "src/large.ts"), "utf8");
    expect(after).toContain("export const TARGET = 'after';");
    expect(after).toContain("export const line_1 = 1;");
    expect(after).toContain("export const line_1200 = 1200;");
    expect(after.split("\n").length).toBeGreaterThan(1000);
    expect(result.fileDiffs?.[0]?.diff).toMatch(/TARGET = 'after'/u);
    // Diff should be compact relative to full file size.
    expect(result.fileDiffs?.[0]?.diff.length ?? 0).toBeLessThan(4_000);
  });

  it("fails cleanly on ambiguous matches with line-context hints", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/dup.ts"),
      "foo = 1;\nbar = 2;\nfoo = 3;\n",
      "utf8",
    );

    const result = await editFilePatchTool.execute(
      {
        path: "src/dup.ts",
        old_string: "foo",
        new_string: "baz",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/matched 2 times/u);
    expect(result.content).toMatch(/match at line 1/u);
    expect(result.content).toMatch(/match at line 3/u);
    expect(readFileSync(join(root, "src/dup.ts"), "utf8")).toBe(
      "foo = 1;\nbar = 2;\nfoo = 3;\n",
    );
  });

  it("supports replace_all for intentional multi-match edits", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/dup.ts"), "foo\nfoo\n", "utf8");

    const result = await editFilePatchTool.execute(
      {
        path: "src/dup.ts",
        old_string: "foo",
        new_string: "bar",
        replace_all: true,
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "src/dup.ts"), "utf8")).toBe("bar\nbar\n");
  });

  it("rejects path escape attempts", async () => {
    const root = tempWorkspace();
    const result = await editFilePatchTool.execute(
      {
        path: "../outside.ts",
        old_string: "a",
        new_string: "b",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toMatch(/contained workspace-relative path/u);
  });

  it("includes helpful context when old_string is missing", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/miss.ts"),
      "const alpha = 1;\nconst beta = 2;\n",
      "utf8",
    );
    const result = await editFilePatchTool.execute(
      {
        path: "src/miss.ts",
        old_string: "const gamma = 3;",
        new_string: "const gamma = 4;",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toMatch(/oldText not found/u);
    expect(result.content).toMatch(/line/u);
  });
});
