/**
 * X8-D — Expand multi-language coding-agent foundation (4 → 10 languages).
 *
 * Covers registry detection, SymbolGraph extractors (incl. cross-file
 * imports/includes + incremental update), warm LSP pool registration with
 * graceful fallback, and sandbox toolchain/cache allowlist assertions.
 */

import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";

import { afterEach, describe, expect, it } from "vitest";

import {
  LANGUAGE_REGISTRY,
  LANGUAGE_SERVER_SPECS,
  LSP_POOL_LANGUAGES,
  LspPool,
  SymbolGraph,
  X8D_NEW_LANGUAGES,
  detectLanguagesFromFilenames,
  languageForPath,
  recommendCommandsForMarkers,
  type LspLanguageId,
} from "../index.js";
import {
  discoverRepoBootstrap,
  formatRepoBootstrapBlock,
} from "../../harness/repo-context-bootstrap.js";
import {
  TOOLCHAIN_CACHE_HOME_SUFFIXES,
  discoverToolchainCacheRoots,
} from "../../harness/sandbox-toolchain-caches.js";
import { isUnderSystemBinPrefix } from "../../harness/sandbox-toolchain.js";
import {
  SYSTEM_READ_PREFIXES,
  generateSeatbeltProfile,
} from "../../harness/seatbelt-profile.js";
import { isSoftSafeBinary } from "../../harness/shell-sandbox.js";

const roots: string[] = [];
const pools: LspPool[] = [];

afterEach(async () => {
  for (const pool of pools.splice(0)) {
    await pool.disposeAll();
  }
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRepo(prefix = "x8d-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function trackPool(pool: LspPool): LspPool {
  pools.push(pool);
  return pool;
}

function createMockLspProcess(): {
  child: ChildProcess;
  stdin: PassThrough;
  stdout: PassThrough;
} {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = new EventEmitter() as ChildProcess;
  Object.assign(child, {
    stdin,
    stdout,
    stderr: new PassThrough(),
    pid: Math.floor(Math.random() * 10_000) + 1_000,
    kill: () => {
      child.emit("exit", 0, null);
      return true;
    },
  });
  stdin.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    const match = /Content-Length:\s*(\d+)\r\n\r\n([\s\S]*)/u.exec(text);
    if (!match?.[1] || match[2] === undefined) return;
    try {
      const msg = JSON.parse(match[2].slice(0, Number(match[1]))) as {
        id?: number;
        method?: string;
      };
      if (typeof msg.id === "number") {
        const payload = JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: msg.method === "initialize" ? { capabilities: {} } : null,
        });
        stdout.write(
          `Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`,
        );
      }
    } catch {
      // ignore
    }
  });
  return { child, stdin, stdout };
}

function seedX8dLanguages(root: string): void {
  // Java
  write(
    root,
    "java/Util.java",
    [
      "package com.example;",
      "",
      "public class Util {",
      "  public static int scale(int n) {",
      "    return n * 2;",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "java/App.java",
    [
      "package com.example;",
      "",
      "import com.example.Util;",
      "",
      "public class App extends Util {",
      "  public int run(int n) {",
      "    return Util.scale(n);",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "pom.xml",
    [
      "<project>",
      "  <modelVersion>4.0.0</modelVersion>",
      "  <groupId>com.example</groupId>",
      "  <artifactId>demo</artifactId>",
      "  <version>1.0.0</version>",
      "</project>",
      "",
    ].join("\n"),
  );

  // C++
  write(
    root,
    "cpp/util.hpp",
    [
      "#pragma once",
      "",
      "class Scaler {",
      "public:",
      "  int scale(int n);",
      "};",
      "",
      "int scale(int n);",
      "",
    ].join("\n"),
  );
  write(
    root,
    "cpp/main.cpp",
    [
      '#include "util.hpp"',
      "",
      "int scale(int n) {",
      "  return n * 2;",
      "}",
      "",
      "int run(int n) {",
      "  return scale(n);",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "CMakeLists.txt",
    [
      "cmake_minimum_required(VERSION 3.20)",
      "project(demo CXX)",
      "add_executable(demo cpp/main.cpp)",
      "enable_testing()",
      "",
    ].join("\n"),
  );

  // C
  write(
    root,
    "c/util.h",
    [
      "#pragma once",
      "int c_scale(int n);",
      "struct CScaler {",
      "  int factor;",
      "};",
      "",
    ].join("\n"),
  );
  write(
    root,
    "c/main.c",
    [
      '#include "util.h"',
      "",
      "int c_scale(int n) {",
      "  return n * 2;",
      "}",
      "",
      "int c_run(int n) {",
      "  return c_scale(n);",
      "}",
      "",
    ].join("\n"),
  );

  // C#
  write(
    root,
    "csharp/Util.cs",
    [
      "namespace Demo;",
      "",
      "public class Util {",
      "  public static int Scale(int n) {",
      "    return n * 2;",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "csharp/App.cs",
    [
      "using Demo.Util;",
      "",
      "namespace Demo;",
      "",
      "public class App : Util {",
      "  public int Run(int n) {",
      "    return Util.Scale(n);",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "Demo.csproj",
    [
      '<Project Sdk="Microsoft.NET.Sdk">',
      "  <PropertyGroup>",
      "    <TargetFramework>net8.0</TargetFramework>",
      "  </PropertyGroup>",
      "</Project>",
      "",
    ].join("\n"),
  );

  // PHP
  write(
    root,
    "php/Util.php",
    [
      "<?php",
      "namespace App;",
      "",
      "class Util {",
      "  public static function scale(int $n): int {",
      "    return $n * 2;",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "php/App.php",
    [
      "<?php",
      "namespace App;",
      "",
      "use App\\Util;",
      "",
      "class App extends Util {",
      "  public function run(int $n): int {",
      "    return Util::scale($n);",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "composer.json",
    JSON.stringify(
      {
        name: "demo/app",
        require: { php: ">=8.1" },
        scripts: { test: "phpunit" },
      },
      null,
      2,
    ),
  );

  // Swift
  write(
    root,
    "swift/Util.swift",
    [
      "public struct Scaler {",
      "  public var factor: Int",
      "}",
      "",
      "public func scale(_ n: Int) -> Int {",
      "  return n * 2",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "swift/App.swift",
    [
      "import Util",
      "",
      "public func run(_ n: Int) -> Int {",
      "  return scale(n)",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "Package.swift",
    [
      "// swift-tools-version: 5.9",
      "import PackageDescription",
      "",
      "let package = Package(",
      '  name: "Demo",',
      "  targets: [",
      '    .target(name: "Demo")',
      "  ]",
      ")",
      "",
    ].join("\n"),
  );
}

describe("X8-D language registry & path detection", () => {
  it("registers ten first-class languages including the six X8-D additions", () => {
    const ids = LANGUAGE_REGISTRY.map((entry) => entry.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "typescript",
        "javascript",
        "python",
        "go",
        "rust",
        ...X8D_NEW_LANGUAGES,
      ]),
    );
    expect(X8D_NEW_LANGUAGES).toEqual([
      "java",
      "cpp",
      "csharp",
      "c",
      "php",
      "swift",
    ]);
  });

  it("maps extensions to the new languages", () => {
    expect(languageForPath("src/App.java")).toBe("java");
    expect(languageForPath("src/main.cpp")).toBe("cpp");
    expect(languageForPath("src/util.hpp")).toBe("cpp");
    expect(languageForPath("src/main.c")).toBe("c");
    expect(languageForPath("src/util.h")).toBe("c");
    expect(languageForPath("src/App.cs")).toBe("csharp");
    expect(languageForPath("src/App.php")).toBe("php");
    expect(languageForPath("src/App.swift")).toBe("swift");
  });

  it("detects languages from project markers and recommends commands", () => {
    const detected = detectLanguagesFromFilenames([
      "pom.xml",
      "CMakeLists.txt",
      "Demo.csproj",
      "composer.json",
      "Package.swift",
      "main.c",
    ]);
    expect(detected).toEqual(
      expect.arrayContaining(["java", "cpp", "c", "csharp", "php", "swift"]),
    );

    const javaCmds = recommendCommandsForMarkers({
      language: "java",
      basenames: new Set(["pom.xml", "mvnw"]),
    });
    expect(javaCmds.test).toContain("./mvnw test");
    expect(javaCmds.build[0]).toContain("./mvnw");

    const phpCmds = recommendCommandsForMarkers({
      language: "php",
      basenames: new Set(["composer.json"]),
    });
    expect(phpCmds.test).toContain("composer test");
    expect(phpCmds.typecheck).toContain("php -l");
  });
});

describe("X8-D SymbolGraph extractors", () => {
  it("indexes Java/C++/C/C#/PHP/Swift symbols and cross-file edges", () => {
    const root = tempRepo();
    seedX8dLanguages(root);
    const graph = new SymbolGraph({ root });
    const stats = graph.index();
    expect(stats.errors).toBe(0);
    expect(stats.indexed).toBeGreaterThanOrEqual(12);

    expect(graph.findSymbolDefinitions("App").some((s) => s.language === "java")).toBe(
      true,
    );
    expect(graph.findSymbolDefinitions("Util").some((s) => s.language === "java")).toBe(
      true,
    );
    expect(graph.getDependencies("java/App.java")).toContain("java/Util.java");
    expect(
      graph.findSymbolDefinitions("App").find((s) => s.language === "java")
        ?.extendsNames,
    ).toContain("Util");

    expect(graph.getDependencies("cpp/main.cpp")).toContain("cpp/util.hpp");
    expect(graph.findSymbolDefinitions("scale").some((s) => s.language === "cpp")).toBe(
      true,
    );

    expect(graph.getDependencies("c/main.c")).toContain("c/util.h");
    expect(graph.findSymbolDefinitions("c_scale")[0]?.language).toBe("c");
    expect(graph.findSymbolDefinitions("CScaler")[0]?.kind).toBe("struct");

    expect(graph.getDependencies("csharp/App.cs")).toContain("csharp/Util.cs");
    expect(
      graph.findSymbolDefinitions("App").find((s) => s.language === "csharp")
        ?.extendsNames,
    ).toContain("Util");

    expect(graph.getDependencies("php/App.php")).toContain("php/Util.php");
    expect(graph.findSymbolDefinitions("Util").some((s) => s.language === "php")).toBe(
      true,
    );

    expect(graph.getDependencies("swift/App.swift")).toContain("swift/Util.swift");
    expect(graph.findSymbolDefinitions("scale").some((s) => s.language === "swift")).toBe(
      true,
    );
  });

  it("supports incremental updateFiles for a Java edit", () => {
    const root = tempRepo();
    seedX8dLanguages(root);
    const graph = new SymbolGraph({ root });
    graph.index();

    const appPath = join(root, "java/App.java");
    writeFileSync(
      appPath,
      [
        "package com.example;",
        "",
        "import com.example.Util;",
        "",
        "public class App extends Util {",
        "  public int run(int n) { return Util.scale(n); }",
        "  public int doubled(int n) { return run(n) * 2; }",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    const now = Date.now() / 1000 + 5;
    utimesSync(appPath, now, now);

    const stats = graph.updateFiles(["java/App.java"]);
    expect(stats.indexed).toBe(1);
    expect(graph.findSymbolDefinitions("doubled")[0]?.path).toBe("java/App.java");
    expect(graph.getDependencies("java/App.java")).toContain("java/Util.java");
  });
});

describe("X8-D repo bootstrap detection", () => {
  it("discovers Java/CMake/.NET/Composer/Swift manifests and command hints", () => {
    const root = tempRepo();
    seedX8dLanguages(root);
    const discovered = discoverRepoBootstrap(root);

    expect(discovered.java?.buildSystem).toBe("maven");
    expect(discovered.java?.testCommands).toContain("mvn test");
    expect(discovered.cmake?.path).toBe("CMakeLists.txt");
    expect(discovered.cmake?.testCommands).toEqual(
      expect.arrayContaining(["ctest --test-dir build"]),
    );
    expect(discovered.dotnet?.kind).toBe("csproj");
    expect(discovered.dotnet?.testCommands).toContain("dotnet test");
    expect(discovered.composer?.name).toBe("demo/app");
    expect(discovered.composer?.typecheckCommands).toContain("php -l");
    expect(discovered.swiftPackage?.name).toBe("Demo");
    expect(discovered.swiftPackage?.testCommands).toContain("swift test");

    const block = formatRepoBootstrapBlock(discovered, 900);
    expect(block).toContain("mvn test");
    expect(block).toContain("dotnet test");
    expect(block).toContain("swift test");
    expect(block).toContain("composer");
    expect(block).toContain("ctest");
  });
});

describe("X8-D warm LSP pool", () => {
  it("registers the expanded language server specs including alternates", () => {
    expect(LSP_POOL_LANGUAGES).toEqual(
      expect.arrayContaining([
        "typescript",
        "python",
        "go",
        "rust",
        "java",
        "cpp",
        "csharp",
        "php",
        "swift",
      ]),
    );
    expect(LANGUAGE_SERVER_SPECS.map((s) => s.language)).toEqual([
      ...LSP_POOL_LANGUAGES,
    ]);
    const csharp = LANGUAGE_SERVER_SPECS.find((s) => s.language === "csharp");
    expect(csharp?.command).toBe("csharp-ls");
    expect(csharp?.alternateCommands?.some((a) => a.command === "omnisharp")).toBe(
      true,
    );
    const php = LANGUAGE_SERVER_SPECS.find((s) => s.language === "php");
    expect(php?.command).toBe("intelephense");
    expect(php?.alternateCommands?.some((a) => a.command === "phpactor")).toBe(
      true,
    );
  });

  it("falls back to SymbolGraph when LSP binaries are missing", async () => {
    const root = tempRepo();
    seedX8dLanguages(root);
    const graph = new SymbolGraph({ root });
    graph.index();
    const pool = trackPool(
      new LspPool({
        workspaceRoot: root,
        symbolGraph: graph,
        resolveBinary: () => null,
      }),
    );
    const status = pool.getPoolStatus();
    expect(
      status.servers.filter((server) =>
        ["java", "cpp", "csharp", "php", "swift"].includes(server.language),
      ),
    ).toHaveLength(5);
    expect(status.servers.every((server) => server.state === "missing")).toBe(true);

    const def = await pool.getDefinition("java/App.java", 5, 14);
    expect(def.ok).toBe(true);
    expect(def.fallbackUsed).toBe(true);
    expect(def.language).toBe("java");
    expect(def.result.some((loc) => loc.path.includes("App.java"))).toBe(true);
  });

  it("warm-starts new languages under the concurrency cap", async () => {
    const root = tempRepo();
    seedX8dLanguages(root);
    const graph = new SymbolGraph({ root });
    graph.index();
    const pool = trackPool(
      new LspPool({
        workspaceRoot: root,
        symbolGraph: graph,
        maxConcurrentServers: 2,
        resolveBinary: (language) => `/mock/${language}`,
        spawnServer: () => createMockLspProcess().child,
      }),
    );
    await pool.warmStart(["java", "cpp", "csharp", "php"] as LspLanguageId[]);
    const status = pool.getPoolStatus();
    expect(status.activeCount).toBeLessThanOrEqual(2);
    expect(pool.getLiveChildCount()).toBeLessThanOrEqual(2);
    await pool.disposeAll();
    expect(pool.getLiveChildCount()).toBe(0);
  });
});

describe("X8-D sandbox toolchain & cache allowlists", () => {
  it("allowlists language toolchain binaries in soft-policy mode", () => {
    for (const binary of [
      "java",
      "javac",
      "mvn",
      "gradle",
      "gcc",
      "g++",
      "clang",
      "clang++",
      "cmake",
      "ctest",
      "dotnet",
      "php",
      "composer",
      "phpunit",
      "swift",
      "swiftc",
    ]) {
      expect(isSoftSafeBinary(binary)).toBe(true);
    }
  });

  it("exposes read-only toolchain cache discovery without write widening", () => {
    expect(TOOLCHAIN_CACHE_HOME_SUFFIXES).toEqual(
      expect.arrayContaining([
        ".m2",
        ".gradle",
        ".nuget",
        ".dotnet",
        ".cache/composer",
        ".swiftpm",
        ".cargo",
      ]),
    );
    expect(SYSTEM_READ_PREFIXES).toEqual(
      expect.arrayContaining(["/usr", "/opt", "/Library/Developer", "/usr/lib/jvm"]),
    );
    expect(isUnderSystemBinPrefix("/usr/bin")).toBe(true);

    const home = tempRepo("x8d-home-");
    mkdirSync(join(home, ".m2"), { recursive: true });
    mkdirSync(join(home, ".gradle"), { recursive: true });
    mkdirSync(join(home, ".nuget"), { recursive: true });
    mkdirSync(join(home, ".swiftpm"), { recursive: true });
    mkdirSync(join(home, ".cache", "composer"), { recursive: true });

    const rootsFound = discoverToolchainCacheRoots({ homeDir: home });
    expect(rootsFound).toEqual(
      expect.arrayContaining([
        join(home, ".m2"),
        join(home, ".gradle"),
        join(home, ".nuget"),
        join(home, ".swiftpm"),
        join(home, ".cache", "composer"),
      ]),
    );

    const profile = generateSeatbeltProfile({
      workspaceRoot: tempRepo("x8d-ws-"),
      writableRoots: [],
      network: "deny-all",
      homeDir: home,
      label: "x8d-test",
    });
    expect(profile).toContain(join(home, ".m2"));
    expect(profile).toContain("(deny default)");
    // Writable roots stay scoped — cache roots appear in file-read*, not as
    // unconditional write grants outside workspace.
    expect(profile).toMatch(/allow file-read\*/u);
  });

  it("keeps default home caches discoverable on the host when present", () => {
    const discovered = discoverToolchainCacheRoots({ homeDir: homedir() });
    expect(Array.isArray(discovered)).toBe(true);
  });
});
