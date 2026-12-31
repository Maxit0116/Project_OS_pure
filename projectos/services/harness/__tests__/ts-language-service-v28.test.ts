/**
 * V28 Track A — Cross-file broken-caller + import-cycle impact on edits.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  IMPORT_CYCLE_BLOCK_HEADER,
  disposeAllTsLanguageServices,
  formatImportCycleBlock,
  getOrCreateTsLanguageService,
  prependPostEditImpactBlocks,
} from "../ts-language-service.js";

function tempRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeTsconfig(root: string): void {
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

describe("TsLanguageService V28 cross-file impact", () => {
  it("surfaces broken caller diagnostics when an exported signature changes", () => {
    const root = tempRoot("pos-tsls-v28-caller-");
    roots.push(root);
    writeTsconfig(root);
    mkdirSync(join(root, "src"), { recursive: true });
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

    const service = getOrCreateTsLanguageService(root);
    // Change greet to require a number — breaks b.ts caller.
    service.updateFile(
      "src/a.ts",
      [
        "export function greet(name: number): string {",
        "  return `hi ${name}`;",
        "}",
        "",
      ].join("\n"),
    );

    const impact = service.getPostEditCrossFileImpact("src/a.ts");
    const cross = impact.diagnostics.filter((d) => d.file === "src/b.ts");
    expect(cross.length).toBeGreaterThan(0);
    expect(cross.some((d) => /TS\d+/u.test(d.code))).toBe(true);
    expect(impact.importCycles).toEqual([]);
  });

  it("flags a runtime barrel circular dependency as [Import Cycle]", () => {
    const root = tempRoot("pos-tsls-v28-cycle-");
    roots.push(root);
    writeTsconfig(root);
    mkdirSync(join(root, "src"), { recursive: true });
    // a → index → b → a (classic barrel peer cycle; index does not re-export a
    // so the short a→index→a edge is absent).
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

    const service = getOrCreateTsLanguageService(root);
    const impact = service.getPostEditCrossFileImpact("src/a.ts");
    expect(impact.importCycles.length).toBe(1);
    const cycle = impact.importCycles[0]!;
    expect(cycle.text.startsWith(IMPORT_CYCLE_BLOCK_HEADER)).toBe(true);
    expect(cycle.text).toBe(
      `${IMPORT_CYCLE_BLOCK_HEADER} src/a.ts -> src/index.ts -> src/b.ts -> src/a.ts`,
    );
    // Cycle path closes on itself.
    expect(cycle.path[0]).toBe(cycle.path[cycle.path.length - 1]);
  });

  it("does NOT flag import type-only cycles as runtime Import Cycle", () => {
    const root = tempRoot("pos-tsls-v28-typecycle-");
    roots.push(root);
    writeTsconfig(root);
    mkdirSync(join(root, "src"), { recursive: true });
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

    const service = getOrCreateTsLanguageService(root);
    const impact = service.getPostEditCrossFileImpact("src/a.ts");
    expect(impact.importCycles).toEqual([]);
  });

  it("returns zero noise for a clean edit with no callers broken", () => {
    const root = tempRoot("pos-tsls-v28-clean-");
    roots.push(root);
    writeTsconfig(root);
    mkdirSync(join(root, "src"), { recursive: true });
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

    const service = getOrCreateTsLanguageService(root);
    service.updateFile(
      "src/a.ts",
      "export function add(a: number, b: number): number {\n  return a + b + 0;\n}\n",
    );
    const impact = service.getPostEditCrossFileImpact("src/a.ts");
    expect(impact.diagnostics).toEqual([]);
    expect(impact.importCycles).toEqual([]);
    expect(
      prependPostEditImpactBlocks("edit_file ok: src/a.ts", impact),
    ).toBe("edit_file ok: src/a.ts");
    expect(formatImportCycleBlock([])).toBeUndefined();
  });
});
