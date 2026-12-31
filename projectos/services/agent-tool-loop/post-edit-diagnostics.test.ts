/**
 * V28 Track A — edit_file line-1 cross-file [TS Diagnostics] + [Import Cycle].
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
  IMPORT_CYCLE_BLOCK_HEADER,
  TS_DIAGNOSTICS_BLOCK_HEADER,
  disposeAllTsLanguageServices,
} from "../harness/ts-language-service.js";
import { editFileTool } from "./tools/edit-file.js";
import type { AgentToolExecutionContext } from "./types.js";

const roots: string[] = [];

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-v28-postedit-"));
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
        noEmit: true,
        skipLibCheck: true,
      },
      include: ["src/**/*.ts"],
    }),
    "utf8",
  );
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_v28",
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

describe("V28 edit_file post-edit cross-file diagnostics", () => {
  it("surfaces broken caller errors from b.ts inline when a.ts signature changes", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.ts"),
      [
        "export function greet(name: string): string {",
        "  return `hi ${name}`;",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(root, "src/b.ts"),
      [
        'import { greet } from "./a.js";',
        "",
        'export const message = greet("world");',
        "",
      ].join("\n"),
      "utf8",
    );

    const result = await editFileTool.execute(
      {
        path: "src/a.ts",
        old_string: "export function greet(name: string): string {",
        new_string: "export function greet(name: number): string {",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.content.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(true);
    // Cross-file broken caller must appear before the diff/summary.
    const diagEnd = result.content.indexOf("\n\n");
    const header = result.content.slice(0, diagEnd === -1 ? undefined : diagEnd);
    expect(header).toContain("src/b.ts");
    expect(header).toMatch(/TS\d+/u);
    const tsDiagnostics = result.data?.tsDiagnostics;
    expect(Array.isArray(tsDiagnostics)).toBe(true);
    expect(
      (tsDiagnostics as string[]).some((t) => t.includes("src/b.ts")),
    ).toBe(true);
    // Diff / summary comes after the diagnostics block.
    expect(result.content).toContain("edit_file ok: src/a.ts");
    expect(result.content.indexOf(TS_DIAGNOSTICS_BLOCK_HEADER)).toBeLessThan(
      result.content.indexOf("edit_file ok:"),
    );
  });

  it("flags runtime barrel cycles as [Import Cycle] at line 1", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.ts"),
      [
        'import { fromB } from "./index.js";',
        "",
        "export function fromA(): string {",
        "  return fromB();",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(root, "src/b.ts"),
      [
        'import { fromA } from "./a.js";',
        "",
        "export function fromB(): string {",
        "  return fromA();",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(root, "src/index.ts"),
      ['export { fromB } from "./b.js";', ""].join("\n"),
      "utf8",
    );

    const result = await editFileTool.execute(
      {
        path: "src/a.ts",
        old_string: "return fromB();",
        new_string: "return fromB() + '';",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.content).toContain(
      `${IMPORT_CYCLE_BLOCK_HEADER} src/a.ts -> src/index.ts -> src/b.ts -> src/a.ts`,
    );
    expect(result.content.indexOf(IMPORT_CYCLE_BLOCK_HEADER)).toBeLessThan(
      result.content.indexOf("edit_file ok:"),
    );
    const importCycles = result.data?.importCycles;
    expect(Array.isArray(importCycles)).toBe(true);
    expect((importCycles as string[]).length).toBeGreaterThan(0);
  });

  it("does not falsely flag import type cycles", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.ts"),
      [
        'import type { B } from "./b.js";',
        "",
        "export type A = { b: B };",
        "export const aTag = 'a';",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(root, "src/b.ts"),
      [
        'import type { A } from "./a.js";',
        "",
        "export type B = { a: A };",
        "export const bTag = 'b';",
        "",
      ].join("\n"),
      "utf8",
    );

    const result = await editFileTool.execute(
      {
        path: "src/a.ts",
        old_string: "export const aTag = 'a';",
        new_string: "export const aTag = 'a2';",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.content).not.toContain(IMPORT_CYCLE_BLOCK_HEADER);
    expect(result.data?.importCycles).toBeUndefined();
  });

  it("adds zero diagnostic noise for a clean multi-file-safe edit", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.ts"),
      "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/b.ts"),
      'import { add } from "./a.js";\nexport const n = add(1, 2);\n',
      "utf8",
    );

    const result = await editFileTool.execute(
      {
        path: "src/a.ts",
        old_string: "return a + b;",
        new_string: "return a + b + 0;",
      },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.content).not.toContain(TS_DIAGNOSTICS_BLOCK_HEADER);
    expect(result.content).not.toContain(IMPORT_CYCLE_BLOCK_HEADER);
    expect(result.data?.tsDiagnostics).toBeUndefined();
    expect(result.data?.importCycles).toBeUndefined();
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain(
      "a + b + 0",
    );
  });
});
