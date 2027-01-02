/**
 * X1-B — Surgical edit + repo bootstrap + output compressor tests.
 */

import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  applyAtomicMultiFilePatch,
  applySurgicalEdit,
  findExactMatches,
  findFuzzyMatches,
  validateSyntaxBeforeWrite,
} from "../surgical-edit.js";
import {
  DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS,
  discoverRepoBootstrap,
  estimateTokensFromText,
  formatRepoBootstrapBlock,
} from "../repo-context-bootstrap.js";
import {
  compressToolOutput,
  detectRunner,
  stripAnsi,
} from "../output-compressor.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x1b-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

// ---------------------------------------------------------------------------
// Surgical edit — 3 tiers
// ---------------------------------------------------------------------------

describe("applySurgicalEdit tiers", () => {
  it("Tier 1: exact unique substring match", () => {
    const content = [
      "export function add(a: number, b: number): number {",
      "  return a + b;",
      "}",
      "",
    ].join("\n");
    const result = applySurgicalEdit(content, {
      oldText: "  return a + b;",
      newText: "  return a + b + 0;",
    });
    expect(result.ok).toBe(true);
    expect(result.tier).toBe("exact");
    expect(result.content).toContain("return a + b + 0;");
    expect(result.startLine).toBe(2);
  });

  it("Tier 2: whitespace / indentation-tolerant fuzzy match preserves target indent", () => {
    const content = [
      "function run() {",
      "\tconst value = 1;",
      "\treturn value;",
      "}",
      "",
    ].join("\n");
    // Needle uses spaces; file uses tabs.
    const result = applySurgicalEdit(content, {
      oldText: "  const value = 1;\n  return value;",
      newText: "  const value = 2;\n  return value;",
    });
    expect(result.ok).toBe(true);
    expect(result.tier).toBe("fuzzy");
    expect(result.content).toContain("\tconst value = 2;");
    expect(result.content).toContain("\treturn value;");
    expect(result.content).not.toContain("  const value = 2;");
  });

  it("Tier 2: refuses ambiguous fuzzy multi-match with crisp line numbers", () => {
    const content = [
      "function a() {",
      "  return 1;",
      "}",
      "function b() {",
      "  return 1;",
      "}",
      "",
    ].join("\n");
    const result = applySurgicalEdit(content, {
      oldText: "  return 1;",
      newText: "  return 2;",
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/ambiguous match/i);
    expect(result.matchLines).toEqual([2, 5]);
    expect(result.error).toContain("2");
    expect(result.error).toContain("5");
  });

  it("Tier 3: anchor scopes duplicate snippets by aroundLine", () => {
    const content = [
      "function a() {",
      "  return 1;",
      "}",
      "function b() {",
      "  return 1;",
      "}",
      "",
    ].join("\n");
    const result = applySurgicalEdit(content, {
      oldText: "  return 1;",
      newText: "  return 99;",
      anchor: { aroundLine: 5, windowLines: 2 },
    });
    expect(result.ok).toBe(true);
    expect(result.tier).toBe("anchor");
    expect(result.startLine).toBe(5);
    expect(result.content).toContain("function a() {\n  return 1;");
    expect(result.content).toContain("function b() {\n  return 99;");
  });

  it("Tier 3: anchor scopes duplicate snippets by symbolName", () => {
    const content = [
      "export function alpha() {",
      "  const x = 1;",
      "  return x;",
      "}",
      "export function beta() {",
      "  const x = 1;",
      "  return x;",
      "}",
      "",
    ].join("\n");
    const result = applySurgicalEdit(content, {
      oldText: "  const x = 1;",
      newText: "  const x = 42;",
      anchor: { symbolName: "beta", windowLines: 6 },
    });
    expect(result.ok).toBe(true);
    expect(result.tier).toBe("anchor");
    expect(result.content).toMatch(/function alpha\(\) \{\n  const x = 1;/);
    expect(result.content).toMatch(/function beta\(\) \{\n  const x = 42;/);
  });

  it("findExactMatches / findFuzzyMatches helpers locate expected spans", () => {
    const text = "aaa\n  foo  \nbbb\n";
    expect(findExactMatches(text, "  foo  \n").length).toBe(1);
    expect(findFuzzyMatches(text, "foo\n").length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// Pre-write syntax validation
// ---------------------------------------------------------------------------

describe("validateSyntaxBeforeWrite", () => {
  it("accepts valid TypeScript", () => {
    const result = validateSyntaxBeforeWrite(
      "src/ok.ts",
      "export const n: number = 1;\n",
    );
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects TS with parse errors and reports line/col", () => {
    const result = validateSyntaxBeforeWrite(
      "src/bad.ts",
      "export const n = {\n  foo: 1,\n};\nconst broken = (\n",
    );
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]!.line).toBeGreaterThan(0);
    expect(result.errors[0]!.col).toBeGreaterThan(0);
    expect(result.errors[0]!.message.length).toBeGreaterThan(0);
  });

  it("rejects invalid JSON before write", () => {
    const result = validateSyntaxBeforeWrite(
      "config.json",
      '{"ok": true,}\n',
    );
    expect(result.valid).toBe(false);
    expect(result.errors[0]!.message).toMatch(/JSON parse error/i);
  });

  it("accepts valid JSON", () => {
    expect(
      validateSyntaxBeforeWrite("pkg.json", '{"name":"x","version":"1"}\n').valid,
    ).toBe(true);
  });

  it("skips non-checkable extensions as valid", () => {
    expect(validateSyntaxBeforeWrite("README.md", "# hi\n").valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Atomic multi-file patch
// ---------------------------------------------------------------------------

describe("applyAtomicMultiFilePatch", () => {
  it("applies create + edit atomically", () => {
    const root = tempRoot();
    writeFileSync(join(root, "a.ts"), "export const a = 1;\n", "utf8");
    const result = applyAtomicMultiFilePatch(root, [
      {
        op: "edit",
        path: "a.ts",
        oldText: "export const a = 1;",
        newText: "export const a = 2;",
      },
      {
        op: "create",
        path: "b.ts",
        content: "export const b = 3;\n",
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.rolledBack).toBe(false);
    expect(result.appliedFiles.sort()).toEqual(["a.ts", "b.ts"]);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toContain("a = 2");
    expect(readFileSync(join(root, "b.ts"), "utf8")).toContain("b = 3");
  });

  it("validates all ops in memory and writes nothing when syntax fails", () => {
    const root = tempRoot();
    writeFileSync(join(root, "a.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(root, "b.ts"), "export const b = 1;\n", "utf8");
    const result = applyAtomicMultiFilePatch(root, [
      {
        op: "edit",
        path: "a.ts",
        oldText: "export const a = 1;",
        newText: "export const a = 2;",
      },
      {
        op: "edit",
        path: "b.ts",
        oldText: "export const b = 1;",
        newText: "export const b = (",
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.appliedFiles).toEqual([]);
    expect(result.rolledBack).toBe(false);
    expect(result.errors.some((e) => /syntax check failed/i.test(e))).toBe(true);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(readFileSync(join(root, "b.ts"), "utf8")).toBe("export const b = 1;\n");
  });

  it("rolls back all files when a later write fails after partial apply", () => {
    const root = tempRoot();
    writeFileSync(join(root, "keep.ts"), "export const k = 1;\n", "utf8");
    // Parent path is a file so mkdirSync(dirname("parent/child.ts")) fails
    // with ENOTDIR after the first op has already been committed.
    writeFileSync(join(root, "parent"), "i-am-a-file\n", "utf8");

    const result = applyAtomicMultiFilePatch(root, [
      {
        op: "edit",
        path: "keep.ts",
        oldText: "export const k = 1;",
        newText: "export const k = 2;",
      },
      {
        op: "write",
        path: "parent/child.ts",
        content: "export const c = 1;\n",
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(readFileSync(join(root, "keep.ts"), "utf8")).toBe(
      "export const k = 1;\n",
    );
  });

  it("deletes files and rejects missing edit targets without mutation", () => {
    const root = tempRoot();
    writeFileSync(join(root, "gone.ts"), "export const g = 1;\n", "utf8");
    const missing = applyAtomicMultiFilePatch(root, [
      {
        op: "edit",
        path: "nope.ts",
        oldText: "a",
        newText: "b",
      },
    ]);
    expect(missing.ok).toBe(false);
    expect(missing.appliedFiles).toEqual([]);

    const deleted = applyAtomicMultiFilePatch(root, [
      { op: "delete", path: "gone.ts" },
    ]);
    expect(deleted.ok).toBe(true);
    expect(existsSync(join(root, "gone.ts"))).toBe(false);
  });

  it("rejects path escape outside workspace", () => {
    const root = tempRoot();
    const result = applyAtomicMultiFilePatch(root, [
      { op: "create", path: "../outside.ts", content: "x\n" },
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/escape|relative/i);
  });
});

// ---------------------------------------------------------------------------
// Repo bootstrap discovery
// ---------------------------------------------------------------------------

describe("discoverRepoBootstrap + formatRepoBootstrapBlock", () => {
  it("discovers instructions, package scripts, makefile, and CI commands", () => {
    const root = tempRoot();
    writeFileSync(
      join(root, "AGENTS.md"),
      "# Agents\n\nAlways run npm test before finishing.\n",
      "utf8",
    );
    writeFileSync(
      join(root, "CLAUDE.md"),
      "# Claude\n\nPrefer small diffs.\n",
      "utf8",
    );
    mkdirSync(join(root, ".cursor", "rules"), { recursive: true });
    writeFileSync(
      join(root, ".cursor", "rules", "style.md"),
      "Use 2-space indent.\n",
      "utf8",
    );
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: "demo",
          packageManager: "npm@10.9.0",
          scripts: {
            test: "vitest run",
            typecheck: "tsc --noEmit",
            lint: "eslint .",
            build: "tsc -p tsconfig.build.json",
            unrelated: "echo hi",
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    writeFileSync(
      join(root, "Makefile"),
      "test:\n\tvitest run\n\nlint:\n\teslint .\n",
      "utf8",
    );
    mkdirSync(join(root, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(root, ".github", "workflows", "ci.yml"),
      [
        "name: CI",
        "on: [push]",
        "jobs:",
        "  unit:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - name: Install",
        "        run: npm ci",
        "      - name: Unit tests",
        "        run: npm test",
        "      - name: Typecheck",
        "        run: npm run typecheck",
        "      - name: Lint",
        "        run: npm run lint",
        "",
      ].join("\n"),
      "utf8",
    );

    const discovered = discoverRepoBootstrap(root);
    expect(discovered.instructions.map((f) => f.path).sort()).toEqual([
      "AGENTS.md",
      "CLAUDE.md",
    ]);
    expect(discovered.cursorRules.some((r) => r.path.includes("style.md"))).toBe(
      true,
    );
    expect(discovered.packageJson?.relevantScripts.test).toBe("vitest run");
    expect(discovered.packageJson?.relevantScripts.typecheck).toBe(
      "tsc --noEmit",
    );
    expect(discovered.packageJson?.packageManager).toBe("npm@10.9.0");
    expect(discovered.makefile?.targets).toEqual(
      expect.arrayContaining(["test", "lint"]),
    );
    expect(discovered.ciCommands.some((c) => c.kind === "test")).toBe(true);
    expect(discovered.ciCommands.some((c) => c.kind === "typecheck")).toBe(true);

    const block = formatRepoBootstrapBlock(discovered);
    expect(block).toContain("Repo bootstrap");
    expect(block).toContain("AGENTS.md");
    expect(block).toContain("npm run test");
    expect(block).toContain("vitest run");
    expect(block).toContain("make test");
    expect(estimateTokensFromText(block)).toBeLessThanOrEqual(
      DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS + 40,
    );
  });

  it("discovers pyproject / go.mod / Cargo.toml hints", () => {
    const root = tempRoot();
    writeFileSync(
      join(root, "pyproject.toml"),
      '[project]\nname = "demo"\n\n[tool.pytest.ini_options]\nminversion = "7.0"\n',
      "utf8",
    );
    writeFileSync(join(root, "go.mod"), "module example.com/demo\n\ngo 1.22\n", "utf8");
    writeFileSync(
      join(root, "Cargo.toml"),
      '[package]\nname = "demo"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["crates/*"]\n',
      "utf8",
    );
    const discovered = discoverRepoBootstrap(root);
    expect(discovered.pyproject?.testHints.some((h) => /pytest/i.test(h))).toBe(
      true,
    );
    expect(discovered.goMod?.module).toBe("example.com/demo");
    expect(discovered.cargo?.name).toBe("demo");
    expect(discovered.cargo?.hasWorkspace).toBe(true);

    const block = formatRepoBootstrapBlock(discovered, 600);
    expect(block).toContain("go test ./...");
    expect(block).toContain("cargo test");
    expect(block).toContain("pytest");
  });

  it("discovers X8-D Java / CMake / .NET / Composer / Swift manifests", () => {
    const root = tempRoot();
    writeFileSync(
      join(root, "pom.xml"),
      "<project><modelVersion>4.0.0</modelVersion></project>\n",
      "utf8",
    );
    writeFileSync(
      join(root, "CMakeLists.txt"),
      "cmake_minimum_required(VERSION 3.20)\nproject(demo CXX)\n",
      "utf8",
    );
    writeFileSync(
      join(root, "Demo.csproj"),
      '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
      "utf8",
    );
    writeFileSync(
      join(root, "composer.json"),
      JSON.stringify({ name: "demo/app", scripts: { test: "phpunit" } }),
      "utf8",
    );
    writeFileSync(
      join(root, "Package.swift"),
      '// swift-tools-version: 5.9\nimport PackageDescription\nlet package = Package(name: "Demo")\n',
      "utf8",
    );

    const discovered = discoverRepoBootstrap(root);
    expect(discovered.java?.buildSystem).toBe("maven");
    expect(discovered.cmake?.languages).toContain("cpp");
    expect(discovered.dotnet?.kind).toBe("csproj");
    expect(discovered.composer?.name).toBe("demo/app");
    expect(discovered.swiftPackage?.name).toBe("Demo");

    const block = formatRepoBootstrapBlock(discovered, 900);
    expect(block).toContain("mvn test");
    expect(block).toContain("dotnet test");
    expect(block).toContain("swift test");
    expect(block).toContain("php -l");
  });

  it("caps bootstrap block cleanly under maxTokens", () => {
    const root = tempRoot();
    writeFileSync(
      join(root, "AGENTS.md"),
      `${"Always follow the house style. ".repeat(80)}\n`,
      "utf8",
    );
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        scripts: Object.fromEntries(
          Array.from({ length: 20 }, (_, i) => [
            `test:suite${i}`,
            `vitest run suite${i}`,
          ]),
        ),
      }),
      "utf8",
    );
    const discovered = discoverRepoBootstrap(root);
    const block = formatRepoBootstrapBlock(discovered, 200);
    expect(estimateTokensFromText(block)).toBeLessThanOrEqual(220);
    expect(block).toMatch(/truncated|Repo bootstrap/i);
  });
});

// ---------------------------------------------------------------------------
// Output compressor
// ---------------------------------------------------------------------------

function buildNoisyVitestOutput(lines = 250): string {
  const header = [
    "\u001B[33mRUN\u001B[39m v2.1.8 /tmp/demo",
    "",
    "⠋ Transforming...",
    "⠙ Transforming...",
    "⠹ Transforming...",
  ];
  const body: string[] = [];
  for (let i = 0; i < lines - 40; i += 1) {
    body.push(`stdout | src/noise.test.ts > noise ${i}`);
    body.push(`  tick ${i}`);
    body.push(
      "    at runTest (/tmp/demo/node_modules/vitest/dist/chunk.js:10:1)",
    );
    body.push("    at node:internal/process/task_queues:95:5");
  }
  const failure = [
    " ❯ src/math.test.ts (2)",
    "   ✓ adds",
    "   × subtracts",
    "",
    " FAIL  src/math.test.ts > subtracts",
    "AssertionError: expected 3 to be 2",
    "    Expected: 2",
    "    Received: 3",
    "    at Object.<anonymous> (/tmp/demo/src/math.test.ts:12:18)",
    "    at /tmp/demo/src/math.test.ts:12:18",
    "    at runTest (/tmp/demo/node_modules/vitest/dist/chunk.js:10:1)",
    "    at node:internal/process/task_queues:95:5",
    "",
    " FAIL  src/math.test.ts > subtracts",
    "AssertionError: expected 3 to be 2",
    "    Expected: 2",
    "    Received: 3",
    "",
    " Test Files  1 failed | 2 passed (3)",
    "      Tests  2 failed | 8 passed (10)",
    "   Start at  12:00:00",
    "   Duration  1.23s",
  ];
  while (header.length + body.length + failure.length < lines) {
    body.push("spinner noise " + body.length);
  }
  return [...header, ...body, ...failure].join("\n");
}

function buildNoisyTscOutput(lines = 250): string {
  const rows: string[] = ["\u001B[96mtsc\u001B[39m --noEmit", ""];
  for (let i = 0; i < lines - 10; i += 1) {
    const file = i % 3 === 0 ? "src/a.ts" : "node_modules/lib/index.d.ts";
    rows.push(
      `${file}(${(i % 40) + 1},${(i % 20) + 1}): error TS2304: Cannot find name 'x${i % 5}'.`,
    );
    rows.push("  Progress 40%");
  }
  rows.push("Found 80 errors in 12 files.");
  return rows.join("\n");
}

describe("compressToolOutput", () => {
  it("strips ANSI escape codes", () => {
    expect(stripAnsi("\u001B[31mred\u001B[0m")).toBe("red");
  });

  it("detects vitest / tsc runners", () => {
    expect(detectRunner(buildNoisyVitestOutput(80))).toBe("vitest");
    expect(detectRunner(buildNoisyTscOutput(80))).toBe("tsc");
  });

  it("compresses noisy 250-line vitest output by ≥80%", () => {
    const raw = buildNoisyVitestOutput(250);
    expect(raw.split("\n").length).toBeGreaterThanOrEqual(250);
    const result = compressToolOutput(raw);
    expect(result.runner).toBe("vitest");
    expect(result.originalChars).toBe(raw.length);
    expect(result.compressedChars).toBeLessThanOrEqual(3500);
    expect(result.compressedChars).toBe(result.text.length);
    expect(result.reductionRatio).toBeGreaterThanOrEqual(0.8);
    expect(result.text).toMatch(/Summary|failed|passed/i);
    expect(result.failedTests.length).toBeGreaterThan(0);
    expect(result.stackFrames.every((f) => !f.includes("node_modules/"))).toBe(
      true,
    );
    expect(result.stackFrames.every((f) => !f.includes("node:internal/"))).toBe(
      true,
    );
    expect(result.dedupedSignatures.some((s) => s.count > 1)).toBe(true);
    expect(result.text).toMatch(/\(×\d+\)/);
  });

  it("compresses noisy 250-line tsc output by ≥80%", () => {
    const raw = buildNoisyTscOutput(250);
    const result = compressToolOutput(raw, { maxChars: 3500 });
    expect(result.runner).toBe("tsc");
    expect(result.reductionRatio).toBeGreaterThanOrEqual(0.8);
    expect(result.compressedChars).toBeLessThanOrEqual(3500);
    expect(result.text).toMatch(/error TS|signatures|Summary/i);
    expect(result.dedupedSignatures.some((s) => s.count > 1)).toBe(true);
  });

  it("preserves short unrecognized output as raw fallback under maxChars", () => {
    const raw = "hello from a custom tool\nall good\n";
    const result = compressToolOutput(raw);
    expect(result.runner).toBe("unknown");
    expect(result.text).toContain("hello from a custom tool");
    expect(result.compressedChars).toBeLessThanOrEqual(3500);
  });
});
