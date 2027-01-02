/**
 * X2-A — Surgical edit + pre-write syntax check wiring into edit_file.
 */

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

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import {
  applyEditHunksWithSurgicalFallback,
  editFileTool,
  resolveEditFileHunks,
} from "../tools/edit-file.js";
import { createX2AdoptionCounters } from "../x2-adoption.js";
import type { AgentToolExecutionContext } from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-x2a-edit-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x2a_edit",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src"],
      }),
      allowedReadPaths: ["src"],
    },
    permissionRules: [],
    x2Adoption: createX2AdoptionCounters(),
  };
}

describe("X2-A applyEditHunksWithSurgicalFallback", () => {
  it("uses exact surgical tier for unique substring matches", () => {
    const before = "export const n = 1;\n";
    const result = applyEditHunksWithSurgicalFallback(
      before,
      [{ old_string: "const n = 1", new_string: "const n = 2" }],
      [undefined],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.usedSurgical).toBe(true);
    expect(result.surgicalTiers).toEqual(["exact"]);
    expect(result.matchMode).toBe("exact");
    expect(result.next).toContain("const n = 2");
  });

  it("uses fuzzy surgical tier for indent-mismatched needles", () => {
    const before = ["function run() {", "\treturn 1;", "}", ""].join("\n");
    const result = applyEditHunksWithSurgicalFallback(
      before,
      [{ old_string: "  return 1;", new_string: "  return 2;" }],
      [undefined],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.usedSurgical).toBe(true);
    expect(result.surgicalTiers[0]).toBe("fuzzy");
    expect(result.matchMode).toBe("fuzzy-indent");
    expect(result.next).toContain("\treturn 2;");
  });

  it("scopes ambiguous matches with an anchor", () => {
    const before = [
      "function alpha() {",
      "  return value;",
      "}",
      "function beta() {",
      "  return value;",
      "}",
      "",
    ].join("\n");
    const result = applyEditHunksWithSurgicalFallback(
      before,
      [{ old_string: "  return value;", new_string: "  return value + 1;" }],
      [{ symbolName: "beta", aroundLine: 5, windowLines: 3 }],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.surgicalTiers[0]).toBe("anchor");
    expect(result.next).toContain("function beta() {\n  return value + 1;");
    expect(result.next).toContain("function alpha() {\n  return value;");
  });
});

describe("X2-A edit_file live syntax guard", () => {
  it("rejects TS syntax corruption without writing the file", async () => {
    const root = tempWorkspace();
    const path = "src/broken.ts";
    const original = "export const ok = 1;\n";
    writeFileSync(join(root, path), original, "utf8");
    const ctx = ctxFor(root);

    const result = await editFileTool.execute(
      {
        path,
        old_string: "export const ok = 1;",
        new_string: "export const ok = (;",
      },
      ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.content).toContain("[Syntax Check]");
    expect(result.content).toContain("file left unchanged");
    expect(readFileSync(join(root, path), "utf8")).toBe(original);
    expect(ctx.x2Adoption?.syntaxCheckRejections).toBe(1);
  });

  it("rejects JSON syntax corruption without writing", async () => {
    const root = tempWorkspace();
    const path = "src/config.json";
    const original = '{\n  "a": 1\n}\n';
    writeFileSync(join(root, path), original, "utf8");
    const ctx = ctxFor(root);

    const result = await editFileTool.execute(
      {
        path,
        old_string: '"a": 1',
        new_string: '"a": 1,',
      },
      ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.content).toContain("[Syntax Check]");
    expect(readFileSync(join(root, path), "utf8")).toBe(original);
    expect(ctx.x2Adoption?.syntaxCheckRejections).toBe(1);
  });

  it("applies a valid surgical edit and records fuzzy telemetry", async () => {
    const root = tempWorkspace();
    const path = "src/indent.ts";
    writeFileSync(
      join(root, path),
      ["export function add(a: number, b: number) {", "\treturn a - b;", "}", ""].join(
        "\n",
      ),
      "utf8",
    );
    const ctx = ctxFor(root);

    const result = await editFileTool.execute(
      {
        path,
        old_string: "  return a - b;",
        new_string: "  return a + b;",
      },
      ctx,
    );

    expect(result.ok).toBe(true);
    expect(readFileSync(join(root, path), "utf8")).toContain("\treturn a + b;");
    expect(ctx.x2Adoption?.surgicalFuzzyEdits).toBeGreaterThanOrEqual(1);
    expect(result.data?.matchMode).toBe("fuzzy-indent");
  });

  it("keeps resolveEditFileHunks backward compatible (anchors additive)", () => {
    const resolved = resolveEditFileHunks({
      path: "src/a.ts",
      edits: [
        { old_string: "a", new_string: "b" },
        {
          old_string: "c",
          new_string: "d",
          anchor: { aroundLine: 10, windowLines: 5 },
        },
      ],
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.hunks).toHaveLength(2);
    expect(resolved.anchors[0]).toBeUndefined();
    expect(resolved.anchors[1]?.aroundLine).toBe(10);
  });
});
