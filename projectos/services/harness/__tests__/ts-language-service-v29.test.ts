/**
 * V29 Track A — compact/debounced cross-file TS diagnostics.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  CROSS_FILE_LINE_MAX_CHARS,
  MAX_CROSS_FILE_INLINE_LINES,
  TS_DIAGNOSTICS_BLOCK_HEADER,
  clearCrossFileDiagnosticDebounce,
  crossFileDiagnosticSignature,
  disposeAllTsLanguageServices,
  formatCompactCrossFileDiagLines,
  formatPostEditImpactBlocks,
  getOrCreateTsLanguageService,
  truncateCrossFileDiagLine,
  type TsDiagEntry,
  type TsImportCycle,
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

function diag(
  file: string,
  message: string,
  overrides?: Partial<TsDiagEntry>,
): TsDiagEntry {
  const line = overrides?.line ?? 1;
  const column = overrides?.column ?? 1;
  const code = overrides?.code ?? "TS2345";
  const text =
    overrides?.text ?? `${file}:${line}:${column} ${code}: ${message}`;
  return {
    text,
    file,
    line,
    column,
    code,
    message,
    severity: "error",
    ...overrides,
  };
}

const roots: string[] = [];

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

describe("V29 compact cross-file diagnostic formatting", () => {
  it("caps cross-file lines to ≤2 concise lines + summary when more exist", () => {
    const cross = [
      diag("src/b.ts", "Argument of type 'string' is not assignable"),
      diag("src/c.ts", "Property 'x' does not exist on type"),
      diag("src/d.ts", "Expected 2 arguments, but got 1"),
      diag("src/e.ts", "Cannot find name 'foo'"),
      diag("src/e.ts", "Duplicate identifier 'bar'"),
    ];
    const lines = formatCompactCrossFileDiagLines(cross);
    // 2 file lines + summary for remaining.
    expect(lines.length).toBe(MAX_CROSS_FILE_INLINE_LINES + 1);
    expect(lines[0]).toContain("src/b.ts");
    expect(lines[1]).toContain("src/c.ts");
    expect(lines[2]).toMatch(/^\(\+3 more across 2 files\)$/u);
    for (const line of lines.slice(0, 2)) {
      expect(line.length).toBeLessThanOrEqual(CROSS_FILE_LINE_MAX_CHARS);
    }
  });

  it("truncates each cross-file line to ≤120 chars", () => {
    const long = "x".repeat(200);
    const truncated = truncateCrossFileDiagLine(
      `src/b.ts:1:1 TS2345: ${long}`,
    );
    expect(truncated.length).toBeLessThanOrEqual(CROSS_FILE_LINE_MAX_CHARS);
    expect(truncated.endsWith("…")).toBe(true);
  });

  it("keeps local diagnostics + import cycles while capping cross-file", () => {
    const local = [diag("src/a.ts", "Local type error")];
    const cross = [
      diag("src/b.ts", "caller break one"),
      diag("src/c.ts", "caller break two"),
      diag("src/d.ts", "caller break three"),
    ];
    const cycles: TsImportCycle[] = [
      {
        path: ["src/a.ts", "src/b.ts", "src/a.ts"],
        text: "[Import Cycle] src/a.ts -> src/b.ts -> src/a.ts",
      },
    ];
    const formatted = formatPostEditImpactBlocks({
      localDiagnostics: local,
      crossFileDiagnostics: cross,
      importCycles: cycles,
    });
    expect(formatted.block).toBeDefined();
    expect(formatted.block!.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(true);
    expect(formatted.block!).toContain("src/a.ts");
    expect(formatted.block!).toContain("src/b.ts");
    expect(formatted.block!).toContain("src/c.ts");
    expect(formatted.block!).toContain("(+1 more across 1 file)");
    expect(formatted.block!).toContain(
      "[Import Cycle] src/a.ts -> src/b.ts -> src/a.ts",
    );
    expect(formatted.crossFileDiagnosticsSurfaced).toBe(2);
    expect(formatted.importCycleDiagnosticsSurfaced).toBe(1);
    expect(formatted.crossFileDebounced).toBe(false);
  });
});

describe("V29 cross-file diagnostic debounce", () => {
  it("suppresses identical consecutive cross-file signatures", () => {
    const key = tempRoot("pos-tsls-v29-debounce-key-");
    roots.push(key);
    const cross = [
      diag("src/b.ts", "Argument of type 'string' is not assignable"),
      diag("src/c.ts", "Property 'x' does not exist"),
    ];
    const first = formatPostEditImpactBlocks(
      { localDiagnostics: [], crossFileDiagnostics: cross, importCycles: [] },
      { debounceKey: key },
    );
    expect(first.crossFileDebounced).toBe(false);
    expect(first.crossFileDiagnosticsSurfaced).toBe(2);
    expect(first.block).toContain("src/b.ts");

    const second = formatPostEditImpactBlocks(
      { localDiagnostics: [], crossFileDiagnostics: cross, importCycles: [] },
      { debounceKey: key },
    );
    expect(second.crossFileDebounced).toBe(true);
    expect(second.crossFileDiagnosticsSurfaced).toBe(0);
    expect(second.block).toBeUndefined();

    // Local + cycles still surface even when cross-file is debounced.
    const third = formatPostEditImpactBlocks(
      {
        localDiagnostics: [diag("src/a.ts", "still local")],
        crossFileDiagnostics: cross,
        importCycles: [
          {
            path: ["src/a.ts", "src/b.ts", "src/a.ts"],
            text: "[Import Cycle] src/a.ts -> src/b.ts -> src/a.ts",
          },
        ],
      },
      { debounceKey: key },
    );
    expect(third.crossFileDebounced).toBe(true);
    expect(third.crossFileDiagnosticsSurfaced).toBe(0);
    expect(third.block).toContain("src/a.ts");
    expect(third.block).toContain("[Import Cycle]");
    expect(third.block).not.toContain("src/b.ts:1:1");
    expect(third.importCycleDiagnosticsSurfaced).toBe(1);
  });

  it("re-surfaces when the cross-file signature changes", () => {
    const key = tempRoot("pos-tsls-v29-debounce-change-");
    roots.push(key);
    const firstSig = [diag("src/b.ts", "error A")];
    const secondSig = [diag("src/b.ts", "error B")];
    expect(crossFileDiagnosticSignature(firstSig)).not.toBe(
      crossFileDiagnosticSignature(secondSig),
    );

    formatPostEditImpactBlocks(
      { crossFileDiagnostics: firstSig },
      { debounceKey: key },
    );
    const changed = formatPostEditImpactBlocks(
      { crossFileDiagnostics: secondSig },
      { debounceKey: key },
    );
    expect(changed.crossFileDebounced).toBe(false);
    expect(changed.crossFileDiagnosticsSurfaced).toBe(1);
    expect(changed.block).toContain("error B");
  });

  it("debounces live broken-caller impact across consecutive signature edits", () => {
    const root = tempRoot("pos-tsls-v29-live-");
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
    service.updateFile(
      "src/a.ts",
      [
        "export function greet(name: number): string {",
        "  return `hi ${name}`;",
        "}",
        "",
      ].join("\n"),
    );

    const impact1 = service.getPostEditCrossFileImpact("src/a.ts");
    expect(impact1.crossFileDiagnostics.length).toBeGreaterThan(0);
    const formatted1 = formatPostEditImpactBlocks(impact1, {
      debounceKey: root,
    });
    expect(formatted1.crossFileDiagnosticsSurfaced).toBeGreaterThan(0);

    // Same broken signature (no further source change) → debounce.
    const impact2 = service.getPostEditCrossFileImpact("src/a.ts");
    const formatted2 = formatPostEditImpactBlocks(impact2, {
      debounceKey: root,
    });
    expect(formatted2.crossFileDebounced).toBe(true);
    expect(formatted2.crossFileDiagnosticsSurfaced).toBe(0);
  });
});
