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
  applyMultiFileTransaction,
  prepareMultiFileEdits,
} from "./multi-file-transaction.js";
import { applyMultiFilePatchTool } from "./tools/multi-file-patch.js";
import type { AgentToolExecutionContext } from "./types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-mft-"));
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

describe("prepareMultiFileEdits", () => {
  it("validates a successful multi-file patch batch in memory", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(root, "src/b.ts"), "export const b = 2;\n", "utf8");

    const prepared = prepareMultiFileEdits({
      workspaceRoot: root,
      edits: [
        {
          path: "src/a.ts",
          hunks: [{ oldText: "a = 1", newText: "a = 10" }],
        },
        {
          path: "src/b.ts",
          hunks: [{ oldText: "b = 2", newText: "b = 20" }],
        },
      ],
    });
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(prepared.changes).toHaveLength(2);
      expect(prepared.changes[0]!.afterText).toContain("a = 10");
      expect(prepared.changes[1]!.afterText).toContain("b = 20");
    }
    // Disk untouched during prepare.
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );
  });

  it("returns mismatch diagnostic with nearby lines and leaves disk untouched", () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.ts"),
      "const alpha = 1;\nconst beta = 2;\n",
      "utf8",
    );
    writeFileSync(join(root, "src/b.ts"), "const gamma = 3;\n", "utf8");

    const prepared = prepareMultiFileEdits({
      workspaceRoot: root,
      edits: [
        {
          path: "src/a.ts",
          hunks: [{ oldText: "alpha = 1", newText: "alpha = 9" }],
        },
        {
          path: "src/b.ts",
          hunks: [{ oldText: "missing_anchor", newText: "x" }],
        },
      ],
    });
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) {
      expect(prepared.mismatch.path).toBe("src/b.ts");
      expect(prepared.mismatch.editIndex).toBe(1);
      expect(prepared.mismatch.hunkIndex).toBe(0);
      expect(prepared.mismatch.reason).toMatch(/not found/u);
      expect(prepared.mismatch.nearbyLines).toMatch(/line/u);
    }
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toBe(
      "const alpha = 1;\nconst beta = 2;\n",
    );
    expect(readFileSync(join(root, "src/b.ts"), "utf8")).toBe(
      "const gamma = 3;\n",
    );
  });

  it("rejects path escape attempts", () => {
    const root = tempWorkspace();
    const prepared = prepareMultiFileEdits({
      workspaceRoot: root,
      edits: [
        {
          path: "../outside.ts",
          contents: "nope",
          create: true,
        },
      ],
    });
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) {
      expect(prepared.mismatch.reason).toMatch(/workspace-relative/u);
    }
  });
});

describe("applyMultiFileTransaction", () => {
  it("atomically commits a successful multi-file batch", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(root, "src/b.ts"), "export const b = 2;\n", "utf8");

    const result = await applyMultiFileTransaction({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_ok",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      edits: [
        {
          path: "src/a.ts",
          hunks: [{ oldText: "a = 1", newText: "a = 10" }],
        },
        {
          path: "src/b.ts",
          hunks: [{ oldText: "b = 2", newText: "b = 20" }],
        },
        {
          path: "src/c.ts",
          contents: "export const c = 30;\n",
          create: true,
        },
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.backupId).toBeTruthy();
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 10");
    expect(readFileSync(join(root, "src/b.ts"), "utf8")).toContain("b = 20");
    expect(readFileSync(join(root, "src/c.ts"), "utf8")).toContain("c = 30");
    expect(result.fileDiffs?.length).toBe(3);
  });

  it("rolls back cleanly on mid-batch mismatch (disk stays untouched)", async () => {
    const root = tempWorkspace();
    const aBefore = "export const a = 1;\n";
    const bBefore = "export const b = 2;\n";
    writeFileSync(join(root, "src/a.ts"), aBefore, "utf8");
    writeFileSync(join(root, "src/b.ts"), bBefore, "utf8");

    const result = await applyMultiFileTransaction({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_fail",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      edits: [
        {
          path: "src/a.ts",
          hunks: [{ oldText: "a = 1", newText: "a = 99" }],
        },
        {
          path: "src/b.ts",
          hunks: [{ oldText: "DOES_NOT_EXIST", newText: "x" }],
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.mismatch?.path).toBe("src/b.ts");
    expect(result.mismatch?.nearbyLines).toBeTruthy();
    // Critical: first edit must NOT have been written.
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toBe(aBefore);
    expect(readFileSync(join(root, "src/b.ts"), "utf8")).toBe(bBefore);
  });

  it("supports safe delete in an atomic batch", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/keep.ts"), "export const keep = 1;\n", "utf8");
    writeFileSync(join(root, "src/gone.ts"), "export const gone = 1;\n", "utf8");

    const result = await applyMultiFileTransaction({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_del",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      edits: [
        {
          path: "src/keep.ts",
          hunks: [{ oldText: "keep = 1", newText: "keep = 2" }],
        },
        { path: "src/gone.ts", delete: true },
      ],
    });

    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "src/keep.ts"), "utf8")).toContain("keep = 2");
    expect(() => readFileSync(join(root, "src/gone.ts"), "utf8")).toThrow();
  });

  it("applies Tier-2 trailing-ws / indent-normalized matches across files", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.js"),
      "export function add(a, b) {\n  return a + b;  \n}\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/b.js"),
      "export function run() {\n    const value = 1;\n    return value;\n}\n",
      "utf8",
    );

    const result = await applyMultiFileTransaction({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_tier2",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      edits: [
        {
          path: "src/a.js",
          hunks: [
            {
              oldText: "export function add(a, b) {\n  return a + b;\n}",
              newText: "export function add(a, b) {\n  return a + b + 0;\n}",
            },
          ],
        },
        {
          path: "src/b.js",
          hunks: [
            {
              oldText: "  const value = 1;\n  return value;",
              newText: "  const value = 2;\n  return value;",
            },
          ],
        },
      ],
    });

    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "src/a.js"), "utf8")).toContain(
      "return a + b + 0;",
    );
    expect(readFileSync(join(root, "src/b.js"), "utf8")).toContain(
      "    const value = 2;",
    );
  });

  it("rejects ambiguous Tier-2 matches without writing any file", async () => {
    const root = tempWorkspace();
    const aBefore = "return 1;\nreturn 1;\n";
    const bBefore = "export const b = 2;\n";
    writeFileSync(join(root, "src/a.js"), aBefore, "utf8");
    writeFileSync(join(root, "src/b.js"), bBefore, "utf8");

    const result = await applyMultiFileTransaction({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_ambig",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      edits: [
        {
          path: "src/b.js",
          hunks: [{ oldText: "b = 2", newText: "b = 9" }],
        },
        {
          path: "src/a.js",
          hunks: [{ oldText: "return 1;", newText: "return 2;" }],
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.mismatch?.path).toBe("src/a.js");
    expect(result.mismatch?.reason).toMatch(/edit_mismatch|matched 2 times/u);
    expect(readFileSync(join(root, "src/a.js"), "utf8")).toBe(aBefore);
    expect(readFileSync(join(root, "src/b.js"), "utf8")).toBe(bBefore);
  });

  it("rejects syntax-breaking edits when checkSyntax is enabled", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    const result = await applyMultiFileTransaction({
      workspaceRoot: root,
      projectId: "proj_test",
      runId: "run_syntax",
      nodeId: "node_1",
      projectOSRoot: join(root, ".projectos"),
      checkSyntax: true,
      edits: [
        {
          path: "src/a.ts",
          hunks: [{ oldText: "export const a = 1;", newText: "export const a = {" }],
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.mismatch?.reason).toMatch(/syntax/u);
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );
  });
});

describe("apply_multi_file_patch tool", () => {
  it("is registered in the default builtin coding toolset", () => {
    const names = createBuiltinTools().map((tool) => tool.name);
    expect(names).toContain("apply_multi_file_patch");
    expect(names).toContain("edit_file_patch");
    expect(names).toContain("refactor_symbol");
  });

  it("applies a multi-file batch via the tool interface", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/x.ts"), "const x = 1;\n", "utf8");
    writeFileSync(join(root, "src/y.ts"), "const y = 2;\n", "utf8");

    const result = await applyMultiFilePatchTool.execute(
      {
        edits: [
          {
            path: "src/x.ts",
            hunks: [{ old_string: "x = 1", new_string: "x = 8" }],
          },
          {
            path: "src/y.ts",
            hunks: [{ old_string: "y = 2", new_string: "y = 9" }],
          },
        ],
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, "src/x.ts"), "utf8")).toContain("x = 8");
    expect(readFileSync(join(root, "src/y.ts"), "utf8")).toContain("y = 9");
  });

  it("returns structured mismatch without mutating disk", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/x.ts"), "const x = 1;\n", "utf8");
    writeFileSync(join(root, "src/y.ts"), "const y = 2;\n", "utf8");

    const result = await applyMultiFilePatchTool.execute(
      {
        edits: [
          {
            path: "src/x.ts",
            hunks: [{ old_string: "x = 1", new_string: "x = 8" }],
          },
          {
            path: "src/y.ts",
            hunks: [{ old_string: "nope", new_string: "y = 9" }],
          },
        ],
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(false);
    expect(result.content).toMatch(/multi_file_patch_mismatch|not found/u);
    expect(readFileSync(join(root, "src/x.ts"), "utf8")).toBe("const x = 1;\n");
    expect(readFileSync(join(root, "src/y.ts"), "utf8")).toBe("const y = 2;\n");
  });

  it("rejects path escape via the tool", async () => {
    const root = tempWorkspace();
    const result = await applyMultiFilePatchTool.execute(
      {
        edits: [
          {
            path: "../../etc/passwd",
            contents: "x",
            create: true,
          },
        ],
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toMatch(/workspace-relative|Path must/u);
  });
});
