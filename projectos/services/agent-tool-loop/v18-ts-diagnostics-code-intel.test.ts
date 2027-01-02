/**
 * Path C V18 — atomic multi-hunk edit_file + inline [TS Diagnostics] +
 * code_intel integration coverage.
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

import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
  disposeAllTsLanguageServices,
  TS_DIAGNOSTICS_BLOCK_HEADER,
} from "../harness/ts-language-service.js";
import { createGoldenTools, GOLDEN_TOOL_NAMES } from "./index.js";
import { resolveEditFileHunks } from "./tools/edit-file.js";
import { codeIntelTool } from "./tools/code-intel.js";
import { editFileTool } from "./tools/edit-file.js";
import { writeFileTool } from "./tools/write-file.js";
import type { AgentToolExecutionContext } from "./types.js";

const roots: string[] = [];

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-v18-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        strict: true,
        exactOptionalPropertyTypes: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ["src/**/*.ts"],
    }),
    "utf8",
  );
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src"],
  };
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_v18",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: policyForSrc(),
    permissionRules: [],
  };
}

afterEach(() => {
  disposeAllTsLanguageServices();
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("V18/V19 golden tool surface", () => {
  it("keeps 6 default golden tools; code_intel is opt-in", () => {
    const names = createGoldenTools().map((t) => t.name);
    expect(names).toEqual([...GOLDEN_TOOL_NAMES]);
    expect(names).toHaveLength(6);
    expect(names).not.toContain("code_intel");
    expect(
      createGoldenTools({ enableCodeIntel: true }).map((t) => t.name),
    ).toContain("code_intel");
  });
});

describe("V18 resolveEditFileHunks — atomic edits[]", () => {
  it("accepts edits[] as the preferred multi-hunk form", () => {
    const resolved = resolveEditFileHunks({
      path: "src/a.ts",
      edits: [
        { old_string: "a", new_string: "b" },
        { old_string: "c", new_string: "d", replace_all: true },
      ],
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.hunks).toHaveLength(2);
    expect(resolved.hunks[1]!.replace_all).toBe(true);
  });

  it("rejects mixing top-level old/new with edits[]", () => {
    const resolved = resolveEditFileHunks({
      old_string: "a",
      new_string: "b",
      edits: [{ old_string: "c", new_string: "d" }],
    });
    expect(resolved.ok).toBe(false);
  });

  it("rejects mixing edits[] with hunks[]", () => {
    const resolved = resolveEditFileHunks({
      edits: [{ old_string: "a", new_string: "b" }],
      hunks: [{ old_string: "c", new_string: "d" }],
    });
    expect(resolved.ok).toBe(false);
  });
});

describe("V18 edit_file / write_file inline TS diagnostics", () => {
  it("applies atomic multi-hunk edits[] and prepends [TS Diagnostics] at line 1", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      [
        "export function add(a: number, b: number): number {",
        "  return a - b;",
        "}",
        "export const label: string = 'ok';",
        "",
      ].join("\n"),
      "utf8",
    );

    const result = await editFileTool.execute(
      {
        path: "src/math.ts",
        edits: [
          { old_string: "return a - b;", new_string: "return a + b;" },
          {
            old_string: "export const label: string = 'ok';",
            new_string: "export const label: number = 'ok';",
          },
        ],
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.isError).not.toBe(true);
    expect(readFileSync(join(root, "src/math.ts"), "utf8")).toContain(
      "return a + b;",
    );
    expect(result.content.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(true);
    expect(result.content).toMatch(/TS2322/u);
    expect(result.data?.tsDiagnostics).toBeTruthy();
  });

  it("omits [TS Diagnostics] when the edited TS file is clean", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/clean.ts"),
      "export const n = 1;\n",
      "utf8",
    );

    const result = await editFileTool.execute(
      {
        path: "src/clean.ts",
        old_string: "export const n = 1;",
        new_string: "export const n = 2;",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.content).not.toContain(TS_DIAGNOSTICS_BLOCK_HEADER);
    expect(result.data?.tsDiagnostics).toBeUndefined();
  });

  it("does not append TS diagnostics for non-TS edits (JS no-op)", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.js"), "export const n = 1;\n", "utf8");

    const result = await editFileTool.execute(
      {
        path: "src/a.js",
        old_string: "export const n = 1;",
        new_string: "export const n = 2;",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.content).not.toContain(TS_DIAGNOSTICS_BLOCK_HEADER);
  });

  it("rolls back atomically when a later hunk in edits[] fails", async () => {
    const root = tempWorkspace();
    const original = [
      "export function add(a: number, b: number): number {",
      "  return a - b;",
      "}",
      "",
    ].join("\n");
    writeFileSync(join(root, "src/math.ts"), original, "utf8");

    const result = await editFileTool.execute(
      {
        path: "src/math.ts",
        edits: [
          { old_string: "return a - b;", new_string: "return a + b;" },
          { old_string: "DOES_NOT_EXIST", new_string: "x" },
        ],
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(false);
    expect(result.isError).toBe(true);
    expect(readFileSync(join(root, "src/math.ts"), "utf8")).toBe(original);
    expect(result.content).not.toContain(TS_DIAGNOSTICS_BLOCK_HEADER);
  });

  it("write_file prepends [TS Diagnostics] at line 1 for broken .ts contents", async () => {
    const root = tempWorkspace();
    const result = await writeFileTool.execute(
      {
        path: "src/new.ts",
        contents: "export const x: number = 'nope';\n",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(result.content.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(true);
    expect(result.content).toMatch(/TS2322/u);
  });
});

describe("V18 code_intel tool", () => {
  function seedSymbols(root: string): void {
    writeFileSync(
      join(root, "src/math.ts"),
      [
        "export function add(a: number, b: number): number {",
        "  return a + b;",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(root, "src/app.ts"),
      [
        'import { add } from "./math.js";',
        "",
        "export function twice(n: number): number {",
        "  return add(n, n);",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
  }

  it("resolves definition by symbol name", async () => {
    const root = tempWorkspace();
    seedSymbols(root);
    const result = await codeIntelTool.execute(
      {
        action: "definition",
        path: "src/app.ts",
        line: 4,
        symbolOrCol: "add",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/src\/math\.ts/u);
    expect(result.content).toMatch(/add/u);
  });

  it("lists references", async () => {
    const root = tempWorkspace();
    seedSymbols(root);
    const result = await codeIntelTool.execute(
      {
        action: "references",
        path: "src/math.ts",
        line: 1,
        symbol: "add",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/src\/app\.ts/u);
    expect(result.data?.count).toBeGreaterThanOrEqual(2);
  });

  it("returns diagnostics for a broken file", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/bad.ts"),
      "export const x: number = 'nope';\n",
      "utf8",
    );
    const result = await codeIntelTool.execute(
      {
        action: "diagnostics",
        path: "src/bad.ts",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/TS2322/u);
  });
});
