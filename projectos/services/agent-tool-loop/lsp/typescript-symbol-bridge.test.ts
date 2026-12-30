import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { createBuiltinTools } from "../builtins.js";
import type { AgentToolExecutionContext } from "../types.js";
import { lspDiagnosticsTool } from "../tools/lsp-diagnostics.js";
import {
  clearTypeScriptBridgeCache,
  createTypeScriptSymbolBridge,
  lspDefinitionTool,
  lspReferencesTool,
  lspTypeInfoTool,
  TypeScriptSymbolBridge,
} from "./index.js";

const roots: string[] = [];

afterEach(() => {
  clearTypeScriptBridgeCache();
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

/** Multi-file TypeScript fixture: math util + consumer + types. */
function createTsWorkspace(): string {
  const root = tempDir("atl-ts-bridge-");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "bundler",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          esModuleInterop: true,
          rootDir: "src",
        },
        include: ["src/**/*.ts"],
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(
    join(root, "src/math.ts"),
    [
      "/** Add two numbers. */",
      "export function add(a: number, b: number): number {",
      "  return a + b;",
      "}",
      "",
      "export const PI = 3.14;",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src/types.ts"),
    [
      "export interface Point {",
      "  x: number;",
      "  y: number;",
      "}",
      "",
      "export type Id = string;",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src/app.ts"),
    [
      'import { add, PI } from "./math.js";',
      'import type { Point } from "./types.js";',
      "",
      "export function distance(p: Point): number {",
      "  return add(p.x, p.y) * PI;",
      "}",
      "",
      "export const origin: Point = { x: 0, y: 0 };",
      "export const total = add(1, 2);",
      "",
    ].join("\n"),
    "utf8",
  );
  return root;
}

function ctxFor(
  root: string,
  bridge?: TypeScriptSymbolBridge,
): AgentToolExecutionContext {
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
      allowedReadPaths: ["src", "tsconfig.json"],
    },
    permissionRules: [],
    ...(bridge ? { typescriptBridge: bridge } : {}),
  };
}

describe("TypeScriptSymbolBridge", () => {
  let root: string;
  let bridge: TypeScriptSymbolBridge;

  beforeEach(() => {
    root = createTsWorkspace();
    bridge = createTypeScriptSymbolBridge(root);
  });

  afterEach(() => {
    bridge.dispose();
  });

  it("is available when tsconfig.json exists", () => {
    expect(bridge.available).toBe(true);
    expect(bridge.tsconfigPath).toBeDefined();
  });

  it("resolves get_definition across files", () => {
    // `add` usage in app.ts line 5: `return add(p.x, p.y) * PI;`
    // Column of `add` — "  return add(" → 'a' of add is around col 10
    const def = bridge.getDefinition("src/app.ts", 5, 10);
    expect(def).not.toBeNull();
    expect(def!.path).toBe("src/math.ts");
    expect(def!.name).toBe("add");
    expect(def!.line).toBe(2);
    expect(def!.signature).toMatch(/add/u);
  });

  it("resolves get_definition_by_symbol", () => {
    const def = bridge.getDefinitionBySymbol("add");
    expect(def).not.toBeNull();
    expect(def!.path).toBe("src/math.ts");
    expect(def!.name).toBe("add");
    expect(def!.signature).toBeTruthy();
  });

  it("finds cross-file references with line snippets", () => {
    // Definition of `add` in math.ts line 2
    const refs = bridge.findReferences("src/math.ts", 2, 17);
    expect(refs.length).toBeGreaterThanOrEqual(2);
    const paths = new Set(refs.map((r) => r.path));
    expect(paths.has("src/math.ts")).toBe(true);
    expect(paths.has("src/app.ts")).toBe(true);
    const appRefs = refs.filter((r) => r.path === "src/app.ts");
    expect(appRefs.length).toBeGreaterThanOrEqual(1);
    expect(appRefs.some((r) => /add\(/u.test(r.snippet))).toBe(true);
  });

  it("returns hover type info with JSDoc", () => {
    // `add` in math.ts at the function name
    const info = bridge.getTypeInfo("src/math.ts", 2, 17);
    expect(info).not.toBeNull();
    expect(info!.displayType).toMatch(/add/u);
    expect(info!.displayType).toMatch(/number/u);
    expect(info!.documentation).toMatch(/Add two numbers/u);
  });

  it("reports semantic diagnostics for typed errors", () => {
    writeFileSync(
      join(root, "src/bad.ts"),
      "export const oops: number = 'not-a-number';\n",
      "utf8",
    );
    bridge.invalidateFile("src/bad.ts");
    bridge.openFile("src/bad.ts");
    // Force into project via updateFile so LanguageService sees it.
    bridge.updateFile(
      "src/bad.ts",
      "export const oops: number = 'not-a-number';\n",
    );

    const diags = bridge.getFileDiagnostics(["src/bad.ts"]);
    expect(diags.length).toBeGreaterThanOrEqual(1);
    expect(diags.some((d) => d.code === "TS2322")).toBe(true);
    expect(diags[0]!.path).toBe("src/bad.ts");
    expect(diags[0]!.line).toBeGreaterThanOrEqual(1);
    expect(diags[0]!.message).toMatch(/not assignable/iu);
  });

  it("refreshes diagnostics after incremental file edits", () => {
    bridge.updateFile(
      "src/app.ts",
      [
        'import { add, PI } from "./math.js";',
        'import type { Point } from "./types.js";',
        "",
        "export function distance(p: Point): number {",
        "  return add(p.x, 'boom') * PI;",
        "}",
        "",
      ].join("\n"),
    );

    const broken = bridge.getFileDiagnostics(["src/app.ts"]);
    expect(broken.some((d) => d.severity === "error")).toBe(true);

    // Fix the edit — only app.ts version bumps.
    bridge.updateFile(
      "src/app.ts",
      [
        'import { add, PI } from "./math.js";',
        'import type { Point } from "./types.js";',
        "",
        "export function distance(p: Point): number {",
        "  return add(p.x, p.y) * PI;",
        "}",
        "",
      ].join("\n"),
    );

    const fixed = bridge.getFileDiagnostics(["src/app.ts"]);
    const errors = fixed.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(0);
  });

  it("gracefully falls back when tsconfig.json is absent", () => {
    const bare = tempDir("atl-ts-bare-");
    mkdirSync(join(bare, "src"), { recursive: true });
    writeFileSync(join(bare, "src/alone.ts"), "export const x = 1;\n", "utf8");

    const unavailable = createTypeScriptSymbolBridge(bare);
    expect(unavailable.available).toBe(false);
    expect(unavailable.reasonUnavailable).toMatch(/tsconfig/iu);
    expect(unavailable.getDefinition("src/alone.ts", 1, 1)).toBeNull();
    expect(unavailable.getDefinitionBySymbol("x")).toBeNull();
    expect(unavailable.findReferences("src/alone.ts", 1, 14)).toEqual([]);
    expect(unavailable.getTypeInfo("src/alone.ts", 1, 14)).toBeNull();
    expect(unavailable.getFileDiagnostics(["src/alone.ts"])).toEqual([]);
    unavailable.dispose();
  });

  it("returns empty results for non-TS / missing positions without throwing", () => {
    expect(bridge.getDefinition("src/app.ts", 999, 1)).toBeNull();
    expect(bridge.findReferences("src/app.ts", 999, 1)).toEqual([]);
    expect(bridge.getTypeInfo("src/app.ts", 999, 1)).toBeNull();
  });
});

describe("lsp_* AgentToolLoop tools", () => {
  it("registers lsp_definition / lsp_references / lsp_type_info / lsp_diagnostics", () => {
    const names = createBuiltinTools().map((t) => t.name);
    expect(names).toContain("lsp_definition");
    expect(names).toContain("lsp_references");
    expect(names).toContain("lsp_type_info");
    expect(names).toContain("lsp_diagnostics");
  });

  it("lsp_definition returns bounded structured definition", async () => {
    const root = createTsWorkspace();
    const bridge = createTypeScriptSymbolBridge(root);
    const result = await lspDefinitionTool.execute(
      { path: "src/app.ts", line: 5, column: 10 },
      ctxFor(root, bridge),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/src\/math\.ts/u);
    expect(result.content).toMatch(/"name": "add"/u);
    bridge.dispose();
  });

  it("lsp_definition supports symbolName lookup", async () => {
    const root = createTsWorkspace();
    const bridge = createTypeScriptSymbolBridge(root);
    const result = await lspDefinitionTool.execute(
      { symbolName: "Point" },
      ctxFor(root, bridge),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/src\/types\.ts/u);
    bridge.dispose();
  });

  it("lsp_references caps output and includes snippets", async () => {
    const root = createTsWorkspace();
    const bridge = createTypeScriptSymbolBridge(root);
    const result = await lspReferencesTool.execute(
      { path: "src/math.ts", line: 2, column: 17, limit: 10 },
      ctxFor(root, bridge),
    );
    expect(result.ok).toBe(true);
    const data = result.data as {
      count: number;
      references: { path: string; snippet: string }[];
    };
    expect(data.count).toBeGreaterThanOrEqual(2);
    expect(data.references.every((r) => typeof r.snippet === "string")).toBe(
      true,
    );
    bridge.dispose();
  });

  it("lsp_type_info returns display type", async () => {
    const root = createTsWorkspace();
    const bridge = createTypeScriptSymbolBridge(root);
    const result = await lspTypeInfoTool.execute(
      { path: "src/math.ts", line: 2, column: 17 },
      ctxFor(root, bridge),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/number/u);
    bridge.dispose();
  });

  it("lsp_diagnostics uses the bridge when no provider is injected", async () => {
    const root = createTsWorkspace();
    const bridge = createTypeScriptSymbolBridge(root);
    bridge.updateFile(
      "src/bad.ts",
      "export const n: number = false;\n",
    );
    const result = await lspDiagnosticsTool.execute(
      { paths: ["src/bad.ts"] },
      ctxFor(root, bridge),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toMatch(/TS2322|not assignable/iu);
    bridge.dispose();
  });

  it("lsp tools gracefully report unavailable without tsconfig", async () => {
    const bare = tempDir("atl-ts-tools-bare-");
    mkdirSync(join(bare, "src"), { recursive: true });
    writeFileSync(join(bare, "src/x.ts"), "export const x = 1;\n", "utf8");
    const bridge = createTypeScriptSymbolBridge(bare);
    expect(bridge.available).toBe(false);

    const def = await lspDefinitionTool.execute(
      { symbolName: "x" },
      ctxFor(bare, bridge),
    );
    expect(def.ok).toBe(true);
    expect(def.content).toMatch(/available": false/u);

    const refs = await lspReferencesTool.execute(
      { path: "src/x.ts", line: 1, column: 14 },
      ctxFor(bare, bridge),
    );
    expect(refs.ok).toBe(true);
    expect(refs.content).toMatch(/available": false/u);

    const diags = await lspDiagnosticsTool.execute(
      { paths: ["src/x.ts"] },
      ctxFor(bare, bridge),
    );
    expect(diags.ok).toBe(true);
    // Bridge unavailable → empty diagnostics list (not an error).
    expect(diags.data?.count).toBe(0);
    bridge.dispose();
  });
});
