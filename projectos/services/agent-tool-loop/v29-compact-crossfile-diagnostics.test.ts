/**
 * V29 Track A — edit_file compact/debounced cross-file diagnostics + counts.
 */

import {
  mkdirSync,
  mkdtempSync,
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
  clearCrossFileDiagnosticDebounce,
  disposeAllTsLanguageServices,
} from "../harness/ts-language-service.js";
import { editFileTool } from "./tools/edit-file.js";
import type { AgentToolExecutionContext } from "./types.js";

const roots: string[] = [];

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-v29-postedit-"));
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
    runId: "run_v29",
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
  clearCrossFileDiagnosticDebounce();
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("V29 edit_file compact/debounced cross-file diagnostics", () => {
  it("caps cross-file caller lines and reports surfacing counts in data", async () => {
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
    for (const [file, arg] of [
      ["src/b.ts", '"b"'],
      ["src/c.ts", '"c"'],
      ["src/d.ts", '"d"'],
    ] as const) {
      writeFileSync(
        join(root, file),
        [
          'import { greet } from "./a.js";',
          "",
          `export const message = greet(${arg});`,
          "",
        ].join("\n"),
        "utf8",
      );
    }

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
    const diagEnd = result.content.indexOf("\n\n");
    const header = result.content.slice(0, diagEnd === -1 ? undefined : diagEnd);
    const crossLines = header
      .split("\n")
      .filter((line) => /^src\/[bcd]\.ts:/u.test(line));
    expect(crossLines.length).toBeLessThanOrEqual(2);
    for (const line of crossLines) {
      expect(line.length).toBeLessThanOrEqual(120);
    }
    // Three broken callers → summary for the remainder.
    expect(header).toMatch(/\(\+\d+ more across \d+ files?\)/u);
    expect(result.data?.crossFileDiagnosticsSurfaced).toBe(2);
  });

  it("suppresses duplicate cross-file signatures on consecutive edits", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.ts"),
      [
        "export function greet(name: string): string {",
        "  return `hi ${name}`;",
        "}",
        "export const tag = 'v1';",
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

    const first = await editFileTool.execute(
      {
        path: "src/a.ts",
        old_string: "export function greet(name: string): string {",
        new_string: "export function greet(name: number): string {",
      },
      ctxFor(root),
    );
    expect(first.ok).toBe(true);
    expect(first.data?.crossFileDiagnosticsSurfaced).toBeGreaterThan(0);
    expect(first.content).toContain("src/b.ts");

    // Harmless local edit that does not change the broken-caller signature.
    const second = await editFileTool.execute(
      {
        path: "src/a.ts",
        old_string: "export const tag = 'v1';",
        new_string: "export const tag = 'v2';",
      },
      ctxFor(root),
    );
    expect(second.ok).toBe(true);
    expect(second.data?.crossFileDiagnosticsDebounced).toBe(true);
    expect(second.data?.crossFileDiagnosticsSurfaced).toBeUndefined();
    // Cross-file chatter omitted; summary/diff still present.
    expect(second.content).toContain("edit_file ok: src/a.ts");
    const secondDiag = second.content.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER)
      ? second.content.slice(
          0,
          second.content.indexOf("\n\n") === -1
            ? undefined
            : second.content.indexOf("\n\n"),
        )
      : "";
    expect(secondDiag).not.toContain("src/b.ts");
  });

  it("always surfaces [Import Cycle] even when cross-file is quiet", async () => {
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
    expect(result.content).toContain(IMPORT_CYCLE_BLOCK_HEADER);
    expect(result.data?.importCycleDiagnosticsSurfaced).toBe(1);
  });
});
