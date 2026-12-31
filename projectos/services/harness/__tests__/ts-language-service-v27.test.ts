/**
 * V27 Track A — True lazy cross-file TS LanguageService queries.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  disposeAllTsLanguageServices,
  getOrCreateTsLanguageService,
  tsLanguageServiceCacheSize,
} from "../ts-language-service.js";

function tempRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeMultiFileWorkspace(root: string): void {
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
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src/math.ts"),
    [
      "/** Add two numbers. */",
      "export function add(a: number, b: number): number {",
      "  return a + b;",
      "}",
      "",
      "export interface Vec2 { x: number; y: number }",
      "",
      "export class Calculator {",
      "  sum(values: number[]): number {",
      "    return values.reduce((a, b) => add(a, b), 0);",
      "  }",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src/app.ts"),
    [
      'import { add, Calculator, type Vec2 } from "./math.js";',
      "",
      "export function area(r: number): number {",
      "  return add(r, r);",
      "}",
      "",
      "export function origin(): Vec2 {",
      "  return { x: 0, y: 0 };",
      "}",
      "",
      "export const calc = new Calculator();",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src/extra.ts"),
    [
      'import { add } from "./math.js";',
      "",
      "export function triple(n: number): number {",
      "  return add(n, add(n, n));",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
}

const roots: string[] = [];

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

describe("TsLanguageService V27 cross-file queries", () => {
  it("lazily initializes only on first cross-file query", () => {
    const root = tempRoot("pos-v27-lazy-");
    roots.push(root);
    writeMultiFileWorkspace(root);

    expect(tsLanguageServiceCacheSize()).toBe(0);
    const service = getOrCreateTsLanguageService(root);
    expect(service.initialized).toBe(false);

    const hit = service.goToDefinition("src/app.ts", 4, 10);
    expect(service.initialized).toBe(true);
    expect(hit).not.toBeNull();
  });

  it("goToDefinition returns exact file/line/column + snippet across files", () => {
    const root = tempRoot("pos-v27-def-");
    roots.push(root);
    writeMultiFileWorkspace(root);
    const service = getOrCreateTsLanguageService(root);

    // `add(` on app.ts line 4 — column of `add`
    const line = "  return add(r, r);";
    const col = line.indexOf("add") + 1;
    const hit = service.goToDefinition("src/app.ts", 4, col);
    expect(hit).not.toBeNull();
    expect(hit!.file).toBe("src/math.ts");
    expect(hit!.line).toBe(2);
    expect(hit!.column).toBeGreaterThanOrEqual(1);
    expect(hit!.name).toBe("add");
    expect(hit!.snippet).toBeTruthy();
    expect(hit!.snippet).toContain("function add");
  });

  it("findReferences returns cross-file usages with file/line/preview", () => {
    const root = tempRoot("pos-v27-refs-");
    roots.push(root);
    writeMultiFileWorkspace(root);
    const service = getOrCreateTsLanguageService(root);

    // Definition site of `add` in math.ts
    const defLine = 'export function add(a: number, b: number): number {';
    const col = defLine.indexOf("add") + 1;
    const refs = service.findReferences("src/math.ts", 2, col, {
      maxResults: 20,
    });
    expect(refs.length).toBeGreaterThanOrEqual(3);
    const paths = new Set(refs.map((r) => r.file));
    expect(paths.has("src/math.ts")).toBe(true);
    expect(paths.has("src/app.ts")).toBe(true);
    expect(paths.has("src/extra.ts")).toBe(true);
    expect(refs.every((r) => typeof r.line === "number" && r.line >= 1)).toBe(
      true,
    );
    expect(refs.some((r) => (r.snippet ?? "").includes("add"))).toBe(true);
    expect(refs.every((r) => !r.file.includes("node_modules"))).toBe(true);

    const capped = service.findReferences("src/math.ts", 2, col, {
      maxResults: 2,
    });
    expect(capped.length).toBeLessThanOrEqual(2);
  });

  it("hoverSignature returns inferred type + JSDoc quickInfo", () => {
    const root = tempRoot("pos-v27-hover-");
    roots.push(root);
    writeMultiFileWorkspace(root);
    const service = getOrCreateTsLanguageService(root);

    const defLine = 'export function add(a: number, b: number): number {';
    const col = defLine.indexOf("add") + 1;
    const hover = service.hoverSignature("src/math.ts", 2, col);
    expect(hover).not.toBeNull();
    expect(hover!.signature.length).toBeGreaterThan(0);
    expect(hover!.signature.toLowerCase()).toMatch(/add|function|number/);
    expect(hover!.documentation).toBeTruthy();
    expect(hover!.documentation).toMatch(/Add two numbers/i);
    expect(hover!.file).toBe("src/math.ts");
  });

  it("workspaceSymbols fuzzy-searches classes/functions/interfaces", () => {
    const root = tempRoot("pos-v27-ws-");
    roots.push(root);
    writeMultiFileWorkspace(root);
    const service = getOrCreateTsLanguageService(root);

    const calcHits = service.workspaceSymbols("Calc", { maxResults: 10 });
    expect(calcHits.some((h) => h.name === "Calculator")).toBe(true);
    const calc = calcHits.find((h) => h.name === "Calculator")!;
    expect(calc.file).toBe("src/math.ts");
    expect(calc.kind.toLowerCase()).toMatch(/class/);
    expect(calc.snippet).toBeTruthy();

    const vecHits = service.workspaceSymbols("Vec2", { maxResults: 5 });
    expect(vecHits.some((h) => h.name === "Vec2")).toBe(true);

    const addHits = service.workspaceSymbols("add", { maxResults: 5 });
    expect(addHits.some((h) => h.name === "add")).toBe(true);

    expect(service.workspaceSymbols("")).toEqual([]);
  });

  it("updateFile / disk mtime invalidation refreshes without recreating service", () => {
    const root = tempRoot("pos-v27-incr-");
    roots.push(root);
    writeMultiFileWorkspace(root);
    const service = getOrCreateTsLanguageService(root);

    const before = service.goToDefinition(
      "src/app.ts",
      4,
      "  return add(r, r);".indexOf("add") + 1,
    );
    expect(before).not.toBeNull();
    expect(service.initialized).toBe(true);

    // In-memory rename of the export — definition from app.ts should break.
    service.updateFile(
      "src/math.ts",
      [
        "/** Renamed. */",
        "export function addRenamed(a: number, b: number): number {",
        "  return a + b;",
        "}",
        "",
      ].join("\n"),
    );
    // Same LanguageService instance must still be live (no dispose/recreate).
    expect(service.disposed).toBe(false);
    expect(service.initialized).toBe(true);

    const afterEdit = service.getFileDiagnostics("src/app.ts");
    expect(
      afterEdit.some(
        (d) => d.code === "TS2305" || d.code === "TS2304" || d.severity === "error",
      ),
    ).toBe(true);

    // Restore full math.ts via disk write + invalidateFile (mtime path).
    writeFileSync(
      join(root, "src/math.ts"),
      [
        "/** Add two numbers. */",
        "export function add(a: number, b: number): number {",
        "  return a + b;",
        "}",
        "",
        "export interface Vec2 { x: number; y: number }",
        "",
        "export class Calculator {",
        "  sum(values: number[]): number {",
        "    return values.reduce((a, b) => add(a, b), 0);",
        "  }",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    service.invalidateFile("src/math.ts");
    // Also refresh the importer snapshot so semantic check sees the restore.
    service.invalidateFile("src/app.ts");
    const recovered = service.getFileDiagnostics("src/app.ts");
    expect(recovered.filter((d) => d.severity === "error")).toHaveLength(0);

    // Second invalidate with unchanged mtime is a cheap no-op.
    service.invalidateFile("src/math.ts");
    expect(service.disposed).toBe(false);
    expect(getOrCreateTsLanguageService(root)).toBe(service);
  });
});
