/**
 * Milestone X10-B — Impact cone test selector, dependency signature lookup,
 * and git diff-tree persistent incremental symbol cache.
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { afterEach, describe, expect, it } from "vitest";

import {
  IncrementalSymbolCache,
  SymbolGraph,
  extractDtsSignatures,
  isTestFile,
  lookupDependencySignature,
  selectImpactedTests,
} from "../index.js";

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

function tempRepo(prefix = "x10b-code-intel-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function git(root: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "CI", GIT_AUTHOR_EMAIL: "ci@example.com", GIT_COMMITTER_NAME: "CI", GIT_COMMITTER_EMAIL: "ci@example.com" },
  });
  if ((result.status ?? 1) !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

function initGit(root: string): void {
  git(root, ["init"]);
  git(root, ["config", "user.email", "ci@example.com"]);
  git(root, ["config", "user.name", "CI"]);
}

function seedImpactConeRepo(root: string): void {
  write(
    root,
    "src/core/math.ts",
    [
      "export function mul(a: number, b: number): number {",
      "  return a * b;",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/core/ops.ts",
    [
      'import { mul } from "./math.js";',
      "",
      "export function square(n: number): number {",
      "  return mul(n, n);",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/app.ts",
    [
      'import { square } from "./core/ops.js";',
      "",
      "export function run(n: number): number {",
      "  return square(n);",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/core/math.test.ts",
    [
      'import { mul } from "./math.js";',
      "",
      "export function testMul(): void {",
      "  if (mul(2, 3) !== 6) throw new Error('mul');",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/app.spec.ts",
    [
      'import { run } from "./app.js";',
      "",
      "export function testRun(): void {",
      "  if (run(3) !== 9) throw new Error('run');",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/unrelated.util.ts",
    "export function noop(): void {}\n",
  );
  write(
    root,
    "src/unrelated.util.test.ts",
    [
      'import { noop } from "./unrelated.util.js";',
      "export function testNoop(): void { noop(); }",
      "",
    ].join("\n"),
  );
  write(
    root,
    "py/calc.py",
    ["def add(a, b):", "    return a + b", ""].join("\n"),
  );
  write(
    root,
    "py/test_calc.py",
    ["from calc import add", "", "def test_add():", "    assert add(1, 2) == 3", ""].join(
      "\n",
    ),
  );
  write(root, "go/calc.go", ["package calc", "", "func Add(a, b int) int {", "\treturn a + b", "}", ""].join("\n"));
  write(
    root,
    "go/calc_test.go",
    [
      "package calc",
      "",
      'import "testing"',
      "",
      "func TestAdd(t *testing.T) {",
      "\tif Add(1, 2) != 3 { t.Fatal(1) }",
      "}",
      "",
    ].join("\n"),
  );
}

describe("X10-B impact cone minimal test selector", () => {
  it("detects multi-language test file patterns", () => {
    expect(isTestFile("src/math.test.ts")).toBe(true);
    expect(isTestFile("src/math.spec.tsx")).toBe(true);
    expect(isTestFile("py/test_calc.py")).toBe(true);
    expect(isTestFile("go/calc_test.go")).toBe(true);
    expect(isTestFile("crate/tests/integration.rs")).toBe(true);
    expect(isTestFile("FooTest.java")).toBe(true);
    expect(isTestFile("src/math.ts")).toBe(false);
  });

  it("selects multi-hop impacted tests ranked by distance + symbol overlap", () => {
    const root = tempRepo();
    seedImpactConeRepo(root);
    const graph = new SymbolGraph({ root });
    graph.index();

    const result = selectImpactedTests(["src/core/math.ts"], graph, {
      maxDepth: 3,
    });

    expect(result.fallback).toBe(false);
    const paths = result.tests.map((t) => t.path);
    expect(paths).toContain("src/core/math.test.ts");
    expect(paths).toContain("src/app.spec.ts");
    // Unrelated test should not appear in the reverse-dep cone.
    expect(paths).not.toContain("src/unrelated.util.test.ts");

    const direct = result.tests.find((t) => t.path === "src/core/math.test.ts");
    const far = result.tests.find((t) => t.path === "src/app.spec.ts");
    expect(direct?.distance).toBe(1);
    expect(far?.distance).toBeGreaterThanOrEqual(2);
    expect(direct!.distance).toBeLessThan(far!.distance);
    // Direct importer should rank ahead of multi-hop.
    expect(paths.indexOf("src/core/math.test.ts")).toBeLessThan(
      paths.indexOf("src/app.spec.ts"),
    );
    expect(direct!.symbolOverlap).toBeGreaterThanOrEqual(1);
  });

  it("falls back cleanly when no dependency-reachable tests match", () => {
    const root = tempRepo();
    write(root, "src/lonely.ts", "export const x = 1;\n");
    write(
      root,
      "tests/other.test.ts",
      "export function testOther(): void {}\n",
    );
    const graph = new SymbolGraph({ root });
    graph.index();

    const result = selectImpactedTests(["src/lonely.ts"], graph, {
      maxDepth: 2,
    });
    expect(result.fallback).toBe(true);
    expect(result.fallbackReason).toBe("no-dependency-reachable-tests");
    expect(result.tests.some((t) => t.path === "tests/other.test.ts")).toBe(
      true,
    );
    expect(result.tests[0]?.reasons).toContain("fallback:path-proximity");
  });
});

describe("X10-B dependency signature lookup", () => {
  it("extracts matching .d.ts signatures and respects char/token budget", () => {
    const root = tempRepo();
    const dts = join(root, "node_modules", "demo-lib", "index.d.ts");
    mkdirSync(join(root, "node_modules", "demo-lib"), { recursive: true });
    writeFileSync(
      join(root, "node_modules", "demo-lib", "package.json"),
      JSON.stringify({
        name: "demo-lib",
        types: "index.d.ts",
        exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
      }),
      "utf8",
    );

    const hugeTail = Array.from({ length: 80 }, (_, i) =>
      `export function unused${i}(x: number): number;`,
    ).join("\n");
    writeFileSync(
      dts,
      [
        "export interface Options {",
        "  verbose?: boolean;",
        "}",
        "",
        "export function compute(input: string, opts?: Options): number;",
        "",
        "export type ComputeResult = {",
        "  value: number;",
        "};",
        "",
        hugeTail,
        "",
      ].join("\n"),
      "utf8",
    );

    const extracted = extractDtsSignatures(dts, "compute", 400);
    expect(extracted).toBeTruthy();
    expect(extracted!).toContain("function compute");
    expect(extracted!.length).toBeLessThanOrEqual(400);

    const result = lookupDependencySignature({
      workspaceRoot: root,
      query: "demo-lib",
      diagnosticMessage:
        "Cannot find module 'demo-lib' or its corresponding type declarations. Property 'compute' does not exist.",
      maxChars: 500,
      maxTokens: 80,
    });

    expect(result.packageName).toBe("demo-lib");
    expect(result.snippets.length).toBeGreaterThan(0);
    expect(
      result.snippets.some(
        (s) =>
          s.sourceKind === "typescript-dts" && s.text.includes("compute"),
      ),
    ).toBe(true);
    expect(result.usedChars).toBeLessThanOrEqual(500);
    expect(result.usedTokens).toBeLessThanOrEqual(80);
    // Budget must not dump the entire huge .d.ts tail.
    const joined = result.snippets.map((s) => s.text).join("\n");
    expect(joined).not.toContain("unused79");
    expect(joined.length).toBeLessThan(1200);
  });

  it("reads local Python .pyi stubs when present", () => {
    const root = tempRepo();
    write(
      root,
      "typings/demo_pkg.pyi",
      [
        "class Client:",
        "    def connect(self, host: str) -> None: ...",
        "def ping(url: str) -> bool: ...",
        "",
      ].join("\n"),
    );

    const result = lookupDependencySignature({
      workspaceRoot: root,
      query: "demo_pkg.ping",
      diagnosticMessage:
        "AttributeError: module 'demo_pkg' has no attribute 'ping'",
      maxChars: 400,
    });

    expect(result.snippets.some((s) => s.sourceKind === "python-stub")).toBe(
      true,
    );
    expect(result.snippets.some((s) => s.text.includes("def ping"))).toBe(true);
  });

  it("tolerates missing go binary without crashing", () => {
    const root = tempRepo();
    const result = lookupDependencySignature({
      workspaceRoot: root,
      query: "fmt.Sprintf",
      diagnosticMessage: "undefined: sprintf",
      runGoDoc: () => ({ ok: false, stdout: "", stderr: "go-not-found" }),
    });
    expect(result.snippets).toEqual([]);
    expect(result.notes).toContain("go-binary-absent");
  });
});

describe("X10-B incremental symbol cache (git diff-tree)", () => {
  it("persists cache hit then incrementally invalidates after commit/edit", () => {
    const root = tempRepo();
    seedImpactConeRepo(root);
    initGit(root);
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "seed"]);

    const cache = new IncrementalSymbolCache({ root });
    const first = cache.sync();
    expect(first.cacheHit).toBe(false);
    expect(first.indexStats.indexed).toBeGreaterThan(0);
    expect(first.headSha).toMatch(/^[0-9a-f]+$/i);
    expect(readFileSync(first.persistedPath, "utf8")).toContain(
      '"version":1',
    );

    const graph = cache.getSymbolGraph();
    expect(graph.getFile("src/core/math.ts")).toBeTruthy();
    expect(graph.findSymbolDefinitions("mul")[0]?.path).toBe(
      "src/core/math.ts",
    );

    // Second sync with no edits → full cache hit, no re-index work.
    const second = cache.sync();
    expect(second.cacheHit).toBe(true);
    expect(second.dirtyFiles).toEqual([]);
    expect(second.indexStats.indexed).toBe(0);
    expect(second.indexStats.pruned).toBe(0);
    expect(second.previousHeadSha).toBe(first.headSha);
    expect(second.headSha).toBe(first.headSha);

    // Edit + commit → git diff-tree invalidation of only dirty files.
    const mathPath = join(root, "src/core/math.ts");
    const previous = readFileSync(mathPath, "utf8");
    writeFileSync(
      mathPath,
      `${previous}\nexport function add(a: number, b: number): number { return a + b; }\n`,
      "utf8",
    );
    const now = Date.now() / 1000 + 10;
    utimesSync(mathPath, now, now);
    git(root, ["add", "src/core/math.ts"]);
    git(root, ["commit", "-m", "feat: add"]);

    const third = cache.sync();
    expect(third.cacheHit).toBe(true);
    expect(third.usedGitDiffTree).toBe(true);
    expect(third.dirtyFiles).toContain("src/core/math.ts");
    expect(third.changedFiles).toContain("src/core/math.ts");
    expect(third.indexStats.indexed).toBeGreaterThanOrEqual(1);
    expect(third.headSha).not.toBe(second.headSha);
    expect(
      graph
        .findSymbolDefinitions("add")
        .some((s) => s.path === "src/core/math.ts" && s.language === "typescript"),
    ).toBe(true);

    // Fresh process simulation: hydrate from disk cache, then mtime-only edit.
    const cache2 = new IncrementalSymbolCache({ root });
    const fourth = cache2.sync();
    expect(fourth.cacheHit).toBe(true);
    expect(fourth.dirtyFiles).toEqual([]);

    write(
      root,
      "src/core/brand_new.ts",
      "export function brandNew(): string { return 'x'; }\n",
    );
    const fifth = cache2.sync();
    expect(fifth.cacheHit).toBe(true);
    expect(fifth.addedFiles).toContain("src/core/brand_new.ts");
    expect(fifth.dirtyFiles).toContain("src/core/brand_new.ts");
    expect(cache2.getSymbolGraph().getFile("src/core/brand_new.ts")).toBeTruthy();
    expect(
      cache2.getSymbolGraph().findSymbolDefinitions("brandNew")[0]?.path,
    ).toBe("src/core/brand_new.ts");
  });

  it("hydrates snapshot without re-parsing clean files", () => {
    const root = tempRepo();
    write(root, "src/a.ts", "export const a = 1;\n");
    write(root, "src/b.ts", 'import { a } from "./a.js";\nexport const b = a;\n');
    initGit(root);
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "seed"]);

    const cache = new IncrementalSymbolCache({ root });
    cache.sync();
    const payload = cache.readCacheFile();
    expect(payload?.snapshot.files.length).toBeGreaterThanOrEqual(2);

    const graph = new SymbolGraph({ root });
    graph.hydrateSnapshot(payload!.snapshot);
    expect(graph.getFile("src/a.ts")?.exports).toContain("a");
    expect(graph.getDependencies("src/b.ts")).toContain("src/a.ts");
    expect(graph.getImporters("src/a.ts")).toContain("src/b.ts");
  });
});
