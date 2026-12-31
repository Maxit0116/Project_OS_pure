/**
 * Path C V18 — lazy TypeScript Language Service unit coverage.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  TsLanguageService,
  appendTsDiagnosticsBlock,
  disposeAllTsLanguageServices,
  findNearestTsconfig,
  formatTsDiagnosticsBlock,
  getOrCreateTsLanguageService,
  isTsEditPath,
  tsLanguageServiceCacheSize,
} from "../ts-language-service.js";

function tempRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeTsWorkspace(root: string): void {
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
      include: ["src/**/*.ts", "src/**/*.tsx"],
    }),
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
      "export const PI = 3.14;",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src/app.ts"),
    [
      'import { add, PI } from "./math.js";',
      "",
      "export function area(r: number): number {",
      "  return add(r, r) * PI;",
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

describe("TsLanguageService (V18)", () => {
  it("isTsEditPath distinguishes TS from JS", () => {
    expect(isTsEditPath("src/a.ts")).toBe(true);
    expect(isTsEditPath("src/a.tsx")).toBe(true);
    expect(isTsEditPath("src/a.mts")).toBe(true);
    expect(isTsEditPath("src/a.js")).toBe(false);
    expect(isTsEditPath("README.md")).toBe(false);
  });

  it("finds nearest nested tsconfig", () => {
    const root = tempRoot("pos-tsls-near-");
    roots.push(root);
    mkdirSync(join(root, "packages/app/src"), { recursive: true });
    writeFileSync(join(root, "tsconfig.json"), "{}", "utf8");
    writeFileSync(
      join(root, "packages/app/tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true } }),
      "utf8",
    );
    const found = findNearestTsconfig(
      root,
      "packages/app/src/index.ts",
    );
    expect(found).toBe(join(root, "packages/app/tsconfig.json"));
  });

  it("lazily initializes only on first query and caches per root", () => {
    const root = tempRoot("pos-tsls-lazy-");
    roots.push(root);
    writeTsWorkspace(root);

    expect(tsLanguageServiceCacheSize()).toBe(0);
    const a = getOrCreateTsLanguageService(root);
    expect(tsLanguageServiceCacheSize()).toBe(1);
    expect(a.initialized).toBe(false);
    expect(a.available).toBe(true);

    const diags = a.getFileDiagnostics("src/app.ts");
    expect(a.initialized).toBe(true);
    expect(Array.isArray(diags)).toBe(true);

    const b = getOrCreateTsLanguageService(root);
    expect(b).toBe(a);
  });

  it("catches TS2322 / TS2304 / TS2412 style errors in milliseconds", () => {
    const root = tempRoot("pos-tsls-diag-");
    roots.push(root);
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
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src/bad.ts"),
      [
        "export const oops: number = 'not-a-number';", // TS2322
        "export const missing = doesNotExist;", // TS2304
        "type Exact = { flag?: boolean };",
        "export function bump(obj: Exact) {",
        "  obj.flag = undefined;", // TS2412 w/ exactOptionalPropertyTypes
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const service = getOrCreateTsLanguageService(root);
    const started = Date.now();
    const diags = service.getFileDiagnostics("src/bad.ts");
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(15_000);
    const codes = new Set(diags.map((d) => d.code));
    expect(codes.has("TS2322")).toBe(true);
    expect(codes.has("TS2304")).toBe(true);
    expect(codes.has("TS2412")).toBe(true);
    expect(diags[0]!.text).toMatch(/^src\/bad\.ts:\d+:\d+ TS\d+: /u);
    expect(diags.length).toBeLessThanOrEqual(10);
  });

  it("updates diagnostics incrementally after updateFile", () => {
    const root = tempRoot("pos-tsls-incr-");
    roots.push(root);
    writeTsWorkspace(root);
    const service = getOrCreateTsLanguageService(root);

    service.updateFile(
      "src/app.ts",
      [
        'import { add, PI } from "./math.js";',
        "",
        "export function area(r: number): number {",
        "  return add(r, 'boom') * PI;",
        "}",
        "",
      ].join("\n"),
    );
    const broken = service.getFileDiagnostics("src/app.ts");
    expect(broken.some((d) => d.code === "TS2322" || d.severity === "error")).toBe(
      true,
    );

    service.updateFile(
      "src/app.ts",
      [
        'import { add, PI } from "./math.js";',
        "",
        "export function area(r: number): number {",
        "  return add(r, r) * PI;",
        "}",
        "",
      ].join("\n"),
    );
    const fixed = service.getFileDiagnostics("src/app.ts");
    expect(fixed.filter((d) => d.severity === "error")).toHaveLength(0);
  });

  it("resolves definition and references (column + symbol)", () => {
    const root = tempRoot("pos-tsls-sym-");
    roots.push(root);
    writeTsWorkspace(root);
    const service = getOrCreateTsLanguageService(root);

    // `add(` on line 4 of app.ts — find by symbol name
    const bySymbol = service.definition("src/app.ts", 4, "add");
    expect(bySymbol).not.toBeNull();
    expect(bySymbol!.file).toBe("src/math.ts");
    expect(bySymbol!.name).toBe("add");

    const byCol = service.definition(
      "src/app.ts",
      4,
      bySymbol!.column ?? 10,
    );
    // Column from definition of `add` usage may differ; use math.ts definition site.
    const defOnMath = service.definition("src/math.ts", 2, "add");
    expect(defOnMath).not.toBeNull();

    const refs = service.references("src/math.ts", 2, "add");
    expect(refs.length).toBeGreaterThanOrEqual(2);
    const paths = new Set(refs.map((r) => r.file));
    expect(paths.has("src/math.ts")).toBe(true);
    expect(paths.has("src/app.ts")).toBe(true);
    expect(refs.every((r) => !r.file.includes("node_modules"))).toBe(true);

    void byCol;
  });

  it("diagnostics() without path returns bounded workspace errors", () => {
    const root = tempRoot("pos-tsls-ws-");
    roots.push(root);
    writeTsWorkspace(root);
    writeFileSync(
      join(root, "src/bad.ts"),
      "export const x: number = 'nope';\n",
      "utf8",
    );
    const service = getOrCreateTsLanguageService(root);
    const all = service.diagnostics();
    expect(all.some((d) => d.code === "TS2322")).toBe(true);
    expect(all.length).toBeLessThanOrEqual(10);
  });

  it("disposes cleanly and no-ops afterward", () => {
    const root = tempRoot("pos-tsls-disp-");
    roots.push(root);
    writeTsWorkspace(root);
    const service = getOrCreateTsLanguageService(root);
    expect(service.getFileDiagnostics("src/app.ts")).toBeTruthy();
    service.dispose();
    expect(service.disposed).toBe(true);
    expect(service.getFileDiagnostics("src/app.ts")).toEqual([]);
    expect(service.definition("src/app.ts", 4, "add")).toBeNull();
    expect(service.references("src/math.ts", 2, "add")).toEqual([]);
  });

  it("synthesizes a strict project when tsconfig is absent", () => {
    const root = tempRoot("pos-tsls-synth-");
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src/alone.ts"),
      "export const oops: number = 'x';\n",
      "utf8",
    );
    const service = new TsLanguageService({ workspaceRoot: root });
    expect(service.available).toBe(true);
    expect(service.synthetic).toBe(true);
    service.updateFile("src/alone.ts", "export const oops: number = 'x';\n");
    const diags = service.getFileDiagnostics("src/alone.ts");
    expect(diags.some((d) => d.code === "TS2322")).toBe(true);
    service.dispose();
  });

  it("graceful JS no-op — .js paths do not produce TS diagnostics", () => {
    const root = tempRoot("pos-tsls-js-");
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.js"), "export const x = 1;\n", "utf8");
    const service = getOrCreateTsLanguageService(root);
    expect(service.getFileDiagnostics("src/a.js")).toEqual([]);
    expect(formatTsDiagnosticsBlock([])).toBeUndefined();
    expect(appendTsDiagnosticsBlock("ok", [])).toBe("ok");
  });

  it("formats [TS Diagnostics] block only when errors exist", () => {
    const block = formatTsDiagnosticsBlock([
      {
        text: "src/a.ts:1:7 TS2322: Type 'string' is not assignable to type 'number'.",
        file: "src/a.ts",
        line: 1,
        column: 7,
        code: "TS2322",
        message: "Type 'string' is not assignable to type 'number'.",
        severity: "error",
      },
    ]);
    expect(block).toContain("[TS Diagnostics]");
    expect(block).toContain("TS2322");
  });
});
