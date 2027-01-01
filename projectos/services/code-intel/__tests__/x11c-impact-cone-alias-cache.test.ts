/**
 * Milestone X11-C — 10-language impact-cone parity, tsconfig/go.mod/Cargo
 * monorepo alias resolution, cycle-safe BFS pruning, and warm cache reload.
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
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";

import { afterEach, describe, expect, it } from "vitest";

import {
  IncrementalSymbolCache,
  SymbolGraph,
  clearMonorepoAliasCache,
  isTestFile,
  loadMonorepoAliasIndex,
  matchTsPathPattern,
  resolveMonorepoAlias,
  selectImpactedTests,
  warmReloadSymbolGraph,
} from "../index.js";

const roots: string[] = [];

afterEach(() => {
  clearMonorepoAliasCache();
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRepo(prefix = "x11c-code-intel-"): string {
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
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "CI",
      GIT_AUTHOR_EMAIL: "ci@example.com",
      GIT_COMMITTER_NAME: "CI",
      GIT_COMMITTER_EMAIL: "ci@example.com",
    },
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

describe("X11-C 10-language test-file discovery", () => {
  it("recognizes naming conventions across all X8-D languages", () => {
    const cases: Array<[string, boolean]> = [
      // TypeScript / JavaScript
      ["src/math.test.ts", true],
      ["src/math.spec.tsx", true],
      ["packages/ui/button.test.mjs", true],
      ["src/math.ts", false],
      // Python
      ["py/test_calc.py", true],
      ["py/calc_test.py", true],
      ["py/calc.py", false],
      // Go
      ["go/calc_test.go", true],
      ["go/calc.go", false],
      // Rust
      ["crate/tests/integration.rs", true],
      ["crate/src/math_test.rs", true],
      ["crate/src/lib.rs", false],
      // Java
      ["FooTest.java", true],
      ["FooTests.java", true],
      ["FooIT.java", true],
      ["Foo.java", false],
      // C++
      ["math_test.cpp", true],
      ["math_test.cc", true],
      ["math_test.cxx", true],
      ["math.cpp", false],
      // C
      ["test_math.c", true],
      ["math_test.c", true],
      ["math.c", false],
      // C#
      ["MathTests.cs", true],
      ["MathTest.cs", true],
      ["Math.cs", false],
      // PHP
      ["MathTest.php", true],
      ["Math.php", false],
      // Swift
      ["MathTests.swift", true],
      ["MathTest.swift", true],
      ["Math.swift", false],
    ];

    for (const [path, expected] of cases) {
      expect(isTestFile(path), path).toBe(expected);
    }
  });

  it("selects owning tests for each language via reverse dependency hops", () => {
    const root = tempRepo();

    // TypeScript
    write(root, "ts/math.ts", "export function mul(a: number, b: number) { return a * b; }\n");
    write(
      root,
      "ts/math.test.ts",
      'import { mul } from "./math.js";\nexport function testMul() { mul(2, 3); }\n',
    );

    // Python
    write(root, "py/calc.py", "def add(a, b):\n    return a + b\n");
    write(
      root,
      "py/test_calc.py",
      "from calc import add\n\ndef test_add():\n    assert add(1, 2) == 3\n",
    );

    // Go
    write(root, "go/calc.go", "package calc\n\nfunc Add(a, b int) int { return a + b }\n");
    write(
      root,
      "go/calc_test.go",
      'package calc\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {}\n',
    );

    // Rust
    write(root, "rs/math.rs", "pub fn mul(a: i32, b: i32) -> i32 { a * b }\n");
    write(root, "rs/math_test.rs", "use crate::math;\n");
    write(root, "rs/lib.rs", "pub mod math;\npub mod math_test;\n");

    // Java
    write(
      root,
      "java/Util.java",
      "package com.example;\npublic class Util { public static int scale(int n) { return n * 2; } }\n",
    );
    write(
      root,
      "java/UtilTest.java",
      "package com.example;\nimport com.example.Util;\npublic class UtilTest {}\n",
    );

    // C++
    write(root, "cpp/math.hpp", "#pragma once\nint mul(int a, int b);\n");
    write(root, "cpp/math_test.cpp", '#include "math.hpp"\nint main() { return mul(2,3); }\n');

    // C
    write(root, "c/math.h", "#pragma once\nint c_mul(int a, int b);\n");
    write(root, "c/test_math.c", '#include "math.h"\nint main() { return c_mul(2,3); }\n');

    // C#
    write(root, "csharp/MathUtil.cs", "namespace Demo;\npublic class MathUtil { public static int Mul(int a, int b) => a * b; }\n");
    write(
      root,
      "csharp/MathUtilTests.cs",
      "using Demo.MathUtil;\nnamespace Demo;\npublic class MathUtilTests {}\n",
    );

    // PHP
    write(
      root,
      "php/Math.php",
      "<?php\nnamespace App;\nclass Math { public static function mul(int $a, int $b): int { return $a * $b; } }\n",
    );
    write(
      root,
      "php/MathTest.php",
      "<?php\nnamespace App;\nuse App\\Math;\nclass MathTest {}\n",
    );

    // Swift
    write(root, "swift/Math.swift", "public func mul(_ a: Int, _ b: Int) -> Int { a * b }\n");
    write(root, "swift/MathTests.swift", "import Math\n");

    const graph = new SymbolGraph({ root });
    graph.index();

    const expectations: Array<[string, string]> = [
      ["ts/math.ts", "ts/math.test.ts"],
      ["py/calc.py", "py/test_calc.py"],
      ["go/calc.go", "go/calc_test.go"],
      ["rs/math.rs", "rs/math_test.rs"],
      ["java/Util.java", "java/UtilTest.java"],
      ["cpp/math.hpp", "cpp/math_test.cpp"],
      ["c/math.h", "c/test_math.c"],
      ["csharp/MathUtil.cs", "csharp/MathUtilTests.cs"],
      ["php/Math.php", "php/MathTest.php"],
      ["swift/Math.swift", "swift/MathTests.swift"],
    ];

    for (const [changed, expectedTest] of expectations) {
      const result = selectImpactedTests([changed], graph, { maxDepth: 3 });
      const paths = result.tests.map((t) => t.path);
      expect(paths, `${changed} → ${expectedTest}`).toContain(expectedTest);
      expect(isTestFile(expectedTest)).toBe(true);
    }
  });
});

describe("X11-C monorepo path alias resolution", () => {
  it("matches tsconfig path patterns including wildcards", () => {
    expect(matchTsPathPattern("@app/*", "@app/utils/math")).toBe("utils/math");
    expect(matchTsPathPattern("@lib/math", "@lib/math")).toBe("");
    expect(matchTsPathPattern("@lib/math", "@lib/other")).toBeUndefined();
  });

  it("resolves tsconfig paths so alias imports own their tests", () => {
    const root = tempRepo();
    write(
      root,
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            baseUrl: ".",
            paths: {
              "@app/*": ["packages/app/src/*"],
              "@lib/math": ["packages/lib/src/math.ts"],
            },
          },
        },
        null,
        2,
      ),
    );
    write(
      root,
      "packages/lib/src/math.ts",
      "export function mul(a: number, b: number): number { return a * b; }\n",
    );
    write(
      root,
      "packages/app/src/run.ts",
      'import { mul } from "@lib/math";\nexport function run(n: number) { return mul(n, n); }\n',
    );
    write(
      root,
      "packages/app/src/run.test.ts",
      'import { run } from "@app/run";\nexport function testRun() { run(3); }\n',
    );

    clearMonorepoAliasCache();
    const index = loadMonorepoAliasIndex(root);
    expect(index.tsMappings.some((m) => m.pattern === "@app/*")).toBe(true);
    expect(resolveMonorepoAlias(index, "@lib/math")).toBe(
      "packages/lib/src/math.ts",
    );
    expect(resolveMonorepoAlias(index, "@app/run")).toBe(
      "packages/app/src/run.ts",
    );

    const graph = new SymbolGraph({ root });
    graph.index();
    expect(graph.getDependencies("packages/app/src/run.ts")).toContain(
      "packages/lib/src/math.ts",
    );
    expect(graph.getImporters("packages/lib/src/math.ts")).toContain(
      "packages/app/src/run.ts",
    );
    expect(graph.getDependencies("packages/app/src/run.test.ts")).toContain(
      "packages/app/src/run.ts",
    );

    const result = selectImpactedTests(["packages/lib/src/math.ts"], graph, {
      maxDepth: 3,
    });
    expect(result.fallback).toBe(false);
    expect(result.tests.map((t) => t.path)).toContain(
      "packages/app/src/run.test.ts",
    );
  });

  it("resolves go.mod module roots for in-repo package imports", () => {
    const root = tempRepo();
    write(root, "go.mod", "module github.com/acme/demo\n\ngo 1.22\n");
    write(
      root,
      "pkg/math/math.go",
      "package math\n\nfunc Mul(a, b int) int { return a * b }\n",
    );
    write(
      root,
      "cmd/app/main.go",
      'package main\n\nimport "github.com/acme/demo/pkg/math"\n\nfunc main() { _ = math.Mul(2, 3) }\n',
    );
    write(
      root,
      "cmd/app/main_test.go",
      'package main\n\nimport (\n\t"testing"\n\t"github.com/acme/demo/pkg/math"\n)\n\nfunc TestMainLogic(t *testing.T) { _ = math.Mul(1, 1) }\n',
    );

    clearMonorepoAliasCache();
    const index = loadMonorepoAliasIndex(root);
    expect(index.goModules[0]?.modulePath).toBe("github.com/acme/demo");
    expect(resolveMonorepoAlias(index, "github.com/acme/demo/pkg/math")).toBe(
      "pkg/math/math.go",
    );

    const graph = new SymbolGraph({ root });
    graph.index();
    expect(graph.getImporters("pkg/math/math.go")).toEqual(
      expect.arrayContaining(["cmd/app/main.go", "cmd/app/main_test.go"]),
    );

    const result = selectImpactedTests(["pkg/math/math.go"], graph, {
      maxDepth: 2,
    });
    expect(result.tests.map((t) => t.path)).toContain("cmd/app/main_test.go");
  });

  it("resolves Cargo.toml package roots for crate:: / package imports", () => {
    const root = tempRepo();
    write(
      root,
      "Cargo.toml",
      ['[package]', 'name = "demo_crate"', 'version = "0.1.0"', 'edition = "2021"', ""].join(
        "\n",
      ),
    );
    write(root, "src/lib.rs", "pub mod math;\n");
    write(root, "src/math.rs", "pub fn mul(a: i32, b: i32) -> i32 { a * b }\n");
    write(
      root,
      "src/runner.rs",
      "use demo_crate::math;\npub fn run(n: i32) -> i32 { math::mul(n, n) }\n",
    );
    write(root, "src/runner_test.rs", "use demo_crate::runner;\n");
    // Ensure lib.rs declares the modules so relative edges also exist.
    write(root, "src/lib.rs", "pub mod math;\npub mod runner;\npub mod runner_test;\n");

    clearMonorepoAliasCache();
    const index = loadMonorepoAliasIndex(root);
    expect(index.cargoPackages[0]?.packageName).toBe("demo_crate");
    expect(resolveMonorepoAlias(index, "demo_crate::math")).toBe("src/math.rs");

    const graph = new SymbolGraph({ root });
    graph.index();
    expect(graph.getDependencies("src/runner.rs")).toContain("src/math.rs");

    const result = selectImpactedTests(["src/math.rs"], graph, { maxDepth: 3 });
    expect(result.tests.map((t) => t.path)).toContain("src/runner_test.rs");
  });
});

describe("X11-C cycle-safe transitive graph pruning", () => {
  it("terminates on cyclic reverse-dependency graphs with a visited set", () => {
    const importers = new Map<string, string[]>([
      ["a.ts", ["b.ts"]],
      ["b.ts", ["c.ts"]],
      ["c.ts", ["a.ts", "a.test.ts"]],
    ]);
    const graph = {
      getImporters(path: string) {
        return importers.get(path) ?? [];
      },
      listFiles() {
        return [
          { path: "a.ts" },
          { path: "b.ts" },
          { path: "c.ts" },
          { path: "a.test.ts" },
        ];
      },
      getFile() {
        return undefined;
      },
    };

    const result = selectImpactedTests(["a.ts"], graph, {
      maxDepth: 10,
      maxNodes: 100,
      resolveAliases: false,
    });

    expect(result.truncated).toBe(false);
    expect(result.visitedCount).toBeLessThanOrEqual(4);
    expect(result.scannedFiles.sort()).toEqual(
      ["a.test.ts", "a.ts", "b.ts", "c.ts"].sort(),
    );
    expect(result.tests.map((t) => t.path)).toContain("a.test.ts");
  });

  it("honors maxNodes and reports truncation on large cyclic graphs", () => {
    const importers = new Map<string, string[]>();
    const n = 50;
    for (let i = 0; i < n; i += 1) {
      importers.set(`f${i}.ts`, [`f${(i + 1) % n}.ts`]);
    }
    importers.get("f0.ts")!.push("f0.test.ts");

    const graph = {
      getImporters(path: string) {
        return importers.get(path) ?? [];
      },
      listFiles() {
        return [
          ...Array.from({ length: n }, (_, i) => ({ path: `f${i}.ts` })),
          { path: "f0.test.ts" },
        ];
      },
    };

    const result = selectImpactedTests(["f0.ts"], graph, {
      maxDepth: 100,
      maxNodes: 8,
      resolveAliases: false,
    });

    expect(result.truncated).toBe(true);
    expect(result.visitedCount).toBeLessThanOrEqual(8);
    expect((result.visitedCount ?? 0) + 0).toBeGreaterThan(0);
    // Must finish promptly even with a high hop budget on a cycle.
    expect(result.scannedFiles.length).toBeLessThanOrEqual(8);
  });
});

describe("X11-C warm incremental symbol cache reload", () => {
  it("hydrates from disk quickly without re-indexing clean files", () => {
    const root = tempRepo();
    write(root, "src/a.ts", "export const a = 1;\n");
    write(root, "src/b.ts", 'import { a } from "./a.js";\nexport const b = a;\n');
    write(root, "src/a.test.ts", 'import { a } from "./a.js";\nexport function testA() { return a; }\n');
    write(root, "py/mod.py", "def ping():\n    return 1\n");
    write(root, "py/test_mod.py", "from mod import ping\n\ndef test_ping():\n    assert ping() == 1\n");
    write(root, "go/mod.go", "package mod\n\nfunc Ping() int { return 1 }\n");
    write(root, "go/mod_test.go", "package mod\n");
    write(root, "java/Ping.java", "package demo;\npublic class Ping { public int p() { return 1; } }\n");
    write(root, "java/PingTest.java", "package demo;\nimport demo.Ping;\npublic class PingTest {}\n");
    write(root, "swift/Ping.swift", "public func ping() -> Int { 1 }\n");
    write(root, "swift/PingTests.swift", "import Ping\n");
    write(root, "php/Ping.php", "<?php\nnamespace App;\nclass Ping { public function p(): int { return 1; } }\n");
    write(root, "php/PingTest.php", "<?php\nnamespace App;\nuse App\\Ping;\nclass PingTest {}\n");
    write(root, "csharp/Ping.cs", "namespace Demo;\npublic class Ping { public int P() => 1; }\n");
    write(root, "csharp/PingTests.cs", "namespace Demo;\npublic class PingTests {}\n");
    write(root, "cpp/ping.hpp", "#pragma once\nint ping();\n");
    write(root, "cpp/ping_test.cpp", '#include "ping.hpp"\n');
    write(root, "c/ping.h", "#pragma once\nint c_ping();\n");
    write(root, "c/test_ping.c", '#include "ping.h"\n');
    write(root, "rs/lib.rs", "pub fn ping() -> i32 { 1 }\n");
    write(root, "rs/ping_test.rs", "use crate::ping;\n");

    initGit(root);
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "seed"]);

    const cold = new IncrementalSymbolCache({ root });
    const first = cold.sync();
    expect(first.cacheHit).toBe(false);
    expect(first.indexStats.indexed).toBeGreaterThan(10);
    expect(readFileSync(first.persistedPath, "utf8")).toContain('"version":1');

    const warmStart = performance.now();
    const warm = warmReloadSymbolGraph({ root });
    const warmMs = performance.now() - warmStart;
    expect(warm).toBeTruthy();
    expect(warm!.graph.getFile("src/a.ts")?.exports).toContain("a");
    expect(warm!.graph.getDependencies("src/b.ts")).toContain("src/a.ts");
    expect(warm!.graph.getFile("java/Ping.java")).toBeTruthy();
    expect(warm!.graph.getFile("swift/Ping.swift")).toBeTruthy();
    expect(warm!.graph.getFile("php/Ping.php")).toBeTruthy();
    // Warm hydrate should be snappy (no full re-parse walk).
    expect(warmMs).toBeLessThan(2_000);

    const cache2 = new IncrementalSymbolCache({ root });
    const second = cache2.sync();
    expect(second.cacheHit).toBe(true);
    expect(second.dirtyFiles).toEqual([]);
    expect(second.indexStats.indexed).toBe(0);
    expect(second.indexStats.skippedUnchanged).toBeGreaterThan(0);
  });
});
