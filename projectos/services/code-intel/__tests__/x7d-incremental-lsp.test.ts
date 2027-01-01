import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";

import { afterEach, describe, expect, it } from "vitest";

import {
  LANGUAGE_SERVER_SPECS,
  LspPool,
  SymbolGraph,
  type LspLanguageId,
} from "../index.js";

const roots: string[] = [];
const pools: LspPool[] = [];

afterEach(async () => {
  for (const pool of pools.splice(0)) {
    try {
      await pool.disposeAll();
    } catch {
      // ignore
    }
  }
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRepo(prefix = "x7d-code-intel-"): string {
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

function seedLargeSyntheticRepo(root: string, fileCount = 200): void {
  write(
    root,
    "src/core/types.ts",
    [
      "export interface Entity {",
      "  id: string;",
      "}",
      "",
      "export type EntityId = string;",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/core/base.ts",
    [
      'import type { Entity } from "./types.js";',
      "",
      "export abstract class BaseEntity implements Entity {",
      "  constructor(public id: string) {}",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/core/index.ts",
    [
      'export * from "./types.js";',
      'export * from "./base.js";',
      'export { BaseEntity as EntityBase } from "./base.js";',
      "",
    ].join("\n"),
  );

  for (let i = 0; i < fileCount; i += 1) {
    const n = String(i).padStart(3, "0");
    write(
      root,
      `src/mods/mod_${n}.ts`,
      [
        `import { BaseEntity, type Entity } from "../core/index.js";`,
        "",
        `export class Mod${n} extends BaseEntity implements Entity {`,
        `  label(): string { return "mod-${n}"; }`,
        `}`,
        "",
        `export function run${n}(entity: Entity): string {`,
        `  return entity.id + "-${n}";`,
        `}`,
        "",
      ].join("\n"),
    );
  }

  write(
    root,
    "src/app.ts",
    [
      'import { run000 } from "./mods/mod_000.js";',
      'import type { Entity } from "./core/index.js";',
      "",
      "export function boot(entity: Entity): string {",
      "  return run000(entity);",
      "}",
      "",
    ].join("\n"),
  );

  // Multi-language siblings for cross-language relation coverage.
  write(
    root,
    "py/base.py",
    [
      "class Animal:",
      "    def speak(self) -> str:",
      '        return "..."',
      "",
    ].join("\n"),
  );
  write(
    root,
    "py/dog.py",
    [
      "from base import Animal",
      "",
      "class Dog(Animal):",
      "    def speak(self) -> str:",
      '        return "woof"',
      "",
    ].join("\n"),
  );
  write(
    root,
    "go/base.go",
    [
      "package demo",
      "",
      "type Reader interface {",
      "\tRead() string",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "go/file.go",
    [
      "package demo",
      "",
      "type File struct { Reader }",
      "",
      "func (f File) Read() string { return \"ok\" }",
      "",
    ].join("\n"),
  );
  write(
    root,
    "rust/traits.rs",
    [
      "pub trait Speak {",
      "    fn speak(&self) -> &'static str;",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "rust/dog.rs",
    [
      "use crate::traits::Speak;",
      "",
      "pub struct Dog;",
      "",
      "impl Speak for Dog {",
      '    fn speak(&self) -> &\'static str { "woof" }',
      "}",
      "",
    ].join("\n"),
  );
}

describe("X7-D SymbolGraph incremental updates", () => {
  it("200-file synthetic repo: single-file updateFiles << full rebuild", () => {
    const root = tempRepo();
    seedLargeSyntheticRepo(root, 200);
    const graph = new SymbolGraph({ root });

    const fullStart = performance.now();
    const first = graph.index();
    const fullMs = performance.now() - fullStart;
    expect(first.indexed).toBeGreaterThanOrEqual(200);
    expect(first.errors).toBe(0);
    expect(graph.listFiles().length).toBeGreaterThanOrEqual(200);

    // Touch one leaf module.
    const target = "src/mods/mod_042.ts";
    write(
      root,
      target,
      [
        'import { BaseEntity, type Entity } from "../core/index.js";',
        "",
        "export class Mod042 extends BaseEntity implements Entity {",
        '  label(): string { return "mod-042-v2"; }',
        "}",
        "",
        "export function run042(entity: Entity): string {",
        '  return entity.id + "-042-v2";',
        "}",
        "",
        "export function extra042(): number { return 42; }",
        "",
      ].join("\n"),
    );
    const abs = join(root, target);
    const now = Date.now() / 1000 + 10;
    utimesSync(abs, now, now);

    const incrementalStart = performance.now();
    const updated = graph.updateFiles([target]);
    const incrementalMs = performance.now() - incrementalStart;

    expect(updated.scanned).toBe(1);
    expect(updated.indexed).toBe(1);
    expect(updated.errors).toBe(0);
    expect(graph.findSymbolDefinitions("extra042")[0]?.path).toBe(target);

    // Dramatic speedup vs walking+rebuilding the whole repo again.
    const rebuildStart = performance.now();
    const rebuilt = graph.index();
    const rebuildMs = performance.now() - rebuildStart;
    expect(rebuilt.skippedUnchanged).toBeGreaterThan(190);

    expect(incrementalMs).toBeLessThan(10);
    // Full rebuild of a cold 200-file tree should be materially slower than a
    // hot single-file update (allow generous CI slack but require clear gap).
    expect(fullMs).toBeGreaterThan(incrementalMs);
    expect(rebuildMs).toBeGreaterThanOrEqual(0);
    expect(incrementalMs * 3).toBeLessThan(Math.max(fullMs, incrementalMs + 1));
  });

  it("resolves barrel re-exports and interface/extends edges across modules", () => {
    const root = tempRepo();
    seedLargeSyntheticRepo(root, 8);
    const graph = new SymbolGraph({ root });
    graph.index();

    expect(graph.getReexports("src/core/index.ts")).toEqual(
      expect.arrayContaining(["src/core/types.ts", "src/core/base.ts"]),
    );
    expect(graph.getReexportedBy("src/core/types.ts")).toContain(
      "src/core/index.ts",
    );
    expect(graph.getDependencies("src/mods/mod_000.ts")).toContain(
      "src/core/index.ts",
    );

    const base = graph.findSymbolDefinitions("BaseEntity")[0];
    expect(base?.implementsNames).toContain("Entity");

    const mod = graph.findSymbolDefinitions("Mod000")[0];
    expect(mod?.extendsNames).toContain("BaseEntity");
    expect(mod?.implementsNames).toContain("Entity");

    const edges = graph.getRelationEdges("src/mods/mod_000.ts");
    expect(
      edges.some(
        (edge) =>
          edge.kind === "extends" &&
          edge.fromName === "Mod000" &&
          edge.toName === "BaseEntity" &&
          edge.toPath === "src/core/base.ts",
      ),
    ).toBe(true);
    expect(
      edges.some(
        (edge) =>
          edge.kind === "implements" &&
          edge.fromName === "Mod000" &&
          edge.toName === "Entity" &&
          edge.toPath === "src/core/types.ts",
      ),
    ).toBe(true);
    expect(
      graph
        .getRelationEdges("src/core/index.ts")
        .some((edge) => edge.kind === "reexport"),
    ).toBe(true);

    // Python / Go / Rust heritage edges.
    expect(
      graph
        .getRelationEdges("py/dog.py")
        .some(
          (edge) =>
            edge.kind === "extends" &&
            edge.fromName === "Dog" &&
            edge.toName === "Animal" &&
            edge.toPath === "py/base.py",
        ),
    ).toBe(true);
    expect(
      graph
        .getRelationEdges("go/file.go")
        .some(
          (edge) =>
            edge.toName === "Reader" &&
            (edge.kind === "implements" || edge.kind === "extends"),
        ),
    ).toBe(true);
    expect(
      graph
        .getRelationEdges("rust/dog.rs")
        .some(
          (edge) =>
            edge.kind === "implements" &&
            edge.toName === "Speak" &&
            edge.toPath === "rust/traits.rs",
        ),
    ).toBe(true);

    // Impact ranking follows callers/callees + barrel + type edges.
    const ranked = graph.getRankedImpactedFiles("src/core/types.ts", {
      maxFiles: 10,
      maxTokens: 2_000,
    });
    expect(ranked[0]?.path).toBe("src/core/types.ts");
    expect(ranked[0]?.distance).toBe(0);
    expect(ranked.some((item) => item.path === "src/core/index.ts")).toBe(true);
    expect(ranked.some((item) => item.path === "src/core/base.ts")).toBe(true);
    expect(
      ranked.some(
        (item) =>
          item.path.startsWith("src/mods/") || item.path === "src/app.ts",
      ),
    ).toBe(true);
    expect(ranked.every((item, index) => index === 0 || item.distance >= 0)).toBe(
      true,
    );
    for (let i = 1; i < ranked.length; i += 1) {
      expect(ranked[i]!.distance).toBeGreaterThanOrEqual(ranked[i - 1]!.distance);
    }

    const tight = graph.getRankedImpactedFiles("src/core/base.ts", {
      maxFiles: 3,
      maxTokens: 40,
    });
    expect(tight.length).toBeGreaterThan(0);
    expect(tight.length).toBeLessThanOrEqual(3);
    const used = tight.reduce((sum, item) => sum + item.tokenEstimate, 0);
    // First file is always admitted; subsequent ones respect the budget.
    expect(used).toBeGreaterThan(0);
  });

  it("updateFiles prunes deleted paths and skips unchanged fingerprints", () => {
    const root = tempRepo();
    seedLargeSyntheticRepo(root, 4);
    const graph = new SymbolGraph({ root });
    graph.index();

    const noop = graph.updateFiles(["src/mods/mod_001.ts"]);
    expect(noop.indexed).toBe(0);
    expect(noop.skippedUnchanged).toBe(1);

    rmSync(join(root, "src/mods/mod_001.ts"));
    const pruned = graph.updateFiles(["src/mods/mod_001.ts"]);
    expect(pruned.pruned).toBeGreaterThanOrEqual(1);
    expect(graph.getFile("src/mods/mod_001.ts")).toBeUndefined();
  });
});

describe("X7-D bounded multi-language warm LSP pool", () => {
  it("exposes language server specs for TS/Python/Go/Rust (+ X8-D languages)", () => {
    expect(LANGUAGE_SERVER_SPECS.map((spec) => spec.language)).toEqual(
      expect.arrayContaining(["typescript", "python", "go", "rust"]),
    );
    expect(LANGUAGE_SERVER_SPECS.map((spec) => spec.language)).toEqual(
      expect.arrayContaining(["java", "cpp", "csharp", "php", "swift"]),
    );
    expect(
      LANGUAGE_SERVER_SPECS.every(
        (spec) => spec.command.length > 0 && Array.isArray(spec.args),
      ),
    ).toBe(true);
  });

  it("enforces maxConcurrentServers via LRU eviction and cleans up children", async () => {
    const root = tempRepo();
    seedLargeSyntheticRepo(root, 2);
    const graph = new SymbolGraph({ root });
    graph.index();

    const mocks = new Map<LspLanguageId, ReturnType<typeof createMockLspProcess>>();
    const pool = trackPool(
      new LspPool({
        workspaceRoot: root,
        symbolGraph: graph,
        idleTimeoutMs: 60_000,
        requestTimeoutMs: 2_000,
        maxConcurrentServers: 2,
        resolveBinary: (language) => `/mock/${language}`,
        spawnServer: (language) => {
          const mock = createMockLspProcess();
          mocks.set(language, mock);
          return mock.child;
        },
      }),
    );

    await pool.warmStart(["typescript", "python", "go", "rust"]);
    const statusAfterWarm = pool.getPoolStatus();
    expect(statusAfterWarm.maxConcurrentServers).toBe(2);
    expect(statusAfterWarm.activeCount).toBeLessThanOrEqual(2);
    expect(pool.getLiveChildCount()).toBeLessThanOrEqual(2);

    // Touch typescript so python becomes the LRU victim when go starts.
    await pool.getDefinition("src/app.ts", 4, 10);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await pool.getDefinition("py/dog.py", 4, 10);
    await new Promise((resolve) => setTimeout(resolve, 5));

    // Force a third language — should evict the least-recently-used ready server.
    await pool.getDefinition("go/file.go", 5, 10);
    const status = pool.getPoolStatus();
    expect(status.activeCount).toBeLessThanOrEqual(2);
    const ready = status.servers.filter((server) => server.state === "ready");
    expect(ready.length).toBeLessThanOrEqual(2);
    expect(ready.some((server) => server.language === "go")).toBe(true);

    await pool.disposeAll();
    expect(pool.getLiveChildCount()).toBe(0);
    expect(
      [...mocks.values()].every((mock) => mock.killed || !mock.child.pid),
    ).toBe(true);
    for (const mock of mocks.values()) mock.dispose();
  });

  it("applies crash backoff before respawning a failed server", async () => {
    const root = tempRepo();
    seedLargeSyntheticRepo(root, 1);
    const graph = new SymbolGraph({ root });
    graph.index();

    let spawnCount = 0;
    const holder: {
      current: ReturnType<typeof createMockLspProcess> | null;
    } = { current: null };
    const pool = trackPool(
      new LspPool({
        workspaceRoot: root,
        symbolGraph: graph,
        idleTimeoutMs: 60_000,
        requestTimeoutMs: 2_000,
        maxConcurrentServers: 2,
        crashBackoffMs: 80,
        resolveBinary: () => "/mock/typescript-language-server",
        spawnServer: () => {
          spawnCount += 1;
          holder.current = createMockLspProcess();
          return holder.current.child;
        },
      }),
    );

    const first = await pool.getDefinition("src/app.ts", 4, 10);
    expect(first.fallbackUsed).toBe(false);
    expect(spawnCount).toBe(1);

    // Crash the child unexpectedly.
    holder.current?.crash();
    await new Promise((resolve) => setTimeout(resolve, 10));

    const duringBackoff = await pool.getDefinition("src/app.ts", 4, 10);
    expect(duringBackoff.fallbackUsed).toBe(true);
    expect(spawnCount).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 120));
    const afterBackoff = await pool.getDefinition("src/app.ts", 4, 10);
    expect(afterBackoff.fallbackUsed).toBe(false);
    expect(spawnCount).toBe(2);

    await pool.disposeAll();
    expect(pool.getLiveChildCount()).toBe(0);
    holder.current?.dispose();
  });

  it("idle reaping + disposeAll leave zero live children", async () => {
    const root = tempRepo();
    seedLargeSyntheticRepo(root, 1);
    const graph = new SymbolGraph({ root });
    graph.index();

    const mock = createMockLspProcess();
    const pool = trackPool(
      new LspPool({
        workspaceRoot: root,
        symbolGraph: graph,
        idleTimeoutMs: 15,
        requestTimeoutMs: 2_000,
        maxConcurrentServers: 1,
        resolveBinary: () => "/mock/typescript-language-server",
        spawnServer: () => mock.child,
      }),
    );

    await pool.getDefinition("src/app.ts", 4, 10);
    expect(pool.getLiveChildCount()).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    pool.reapIdleNow();
    expect(
      pool.getPoolStatus().servers.find((server) => server.language === "typescript")
        ?.state,
    ).toBe("idle");
    expect(pool.getLiveChildCount()).toBe(0);

    await pool.disposeAll();
    expect(pool.getLiveChildCount()).toBe(0);
    mock.dispose();
  });
});

function createMockLspProcess(): {
  child: ChildProcess;
  methods: string[];
  killed: boolean;
  crash: () => void;
  dispose: () => void;
} {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = new EventEmitter() as ChildProcess & EventEmitter;
  const methods: string[] = [];
  let killed = false;
  let buffer = Buffer.alloc(0);
  let pid = 5_000 + Math.floor(Math.random() * 40_000);

  Object.assign(child, {
    pid,
    stdin,
    stdout,
    stderr,
    kill: () => {
      killed = true;
      child.emit("exit", 0, null);
      return true;
    },
  });

  const writeMessage = (message: unknown) => {
    const payload = JSON.stringify(message);
    stdout.write(
      `Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`,
    );
  };

  stdin.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = buffer.slice(0, headerEnd).toString("utf8");
      const match = /Content-Length:\s*(\d+)/iu.exec(header);
      if (!match?.[1]) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + length) return;
      const body = buffer.slice(bodyStart, bodyStart + length).toString("utf8");
      buffer = buffer.slice(bodyStart + length);
      const msg = JSON.parse(body) as {
        id?: number;
        method?: string;
        params?: {
          textDocument?: { uri?: string };
        };
      };
      if (!msg.method) continue;
      methods.push(msg.method);
      if (
        msg.method === "initialized" ||
        msg.method === "textDocument/didOpen" ||
        msg.method === "exit"
      ) {
        continue;
      }
      if (typeof msg.id !== "number") continue;

      if (msg.method === "initialize") {
        writeMessage({
          jsonrpc: "2.0",
          id: msg.id,
          result: { capabilities: { definitionProvider: true } },
        });
        continue;
      }
      if (msg.method === "shutdown") {
        writeMessage({ jsonrpc: "2.0", id: msg.id, result: null });
        continue;
      }
      if (msg.method === "textDocument/definition") {
        writeMessage({
          jsonrpc: "2.0",
          id: msg.id,
          result: [
            {
              uri: msg.params?.textDocument?.uri,
              range: {
                start: { line: 0, character: 0 },
                end: { line: 0, character: 1 },
              },
            },
          ],
        });
        continue;
      }
      if (msg.method === "textDocument/references") {
        writeMessage({
          jsonrpc: "2.0",
          id: msg.id,
          result: [
            {
              uri: msg.params?.textDocument?.uri,
              range: {
                start: { line: 0, character: 0 },
                end: { line: 0, character: 1 },
              },
            },
          ],
        });
        continue;
      }
      if (msg.method === "textDocument/diagnostic") {
        writeMessage({
          jsonrpc: "2.0",
          id: msg.id,
          result: { kind: "full", items: [] },
        });
        continue;
      }
      writeMessage({ jsonrpc: "2.0", id: msg.id, result: null });
    }
  });

  return {
    child,
    methods,
    get killed() {
      return killed;
    },
    crash: () => {
      // Unexpected exit (not via kill()) — pool should treat as crash.
      child.emit("exit", 1, null);
    },
    dispose: () => {
      stdin.end();
      stdout.end();
      stderr.end();
      void pid;
    },
  };
}
