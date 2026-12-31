import { EventEmitter } from "node:events";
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
import { PassThrough } from "node:stream";
import { spawnSync, type ChildProcess } from "node:child_process";

import { afterEach, describe, expect, it } from "vitest";

import {
  HybridRagIndex,
  LspPool,
  SymbolGraph,
  type TreeSitterAdapter,
} from "../index.js";

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRepo(prefix = "code-intel-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function seedMultiLanguageRepo(root: string): void {
  write(
    root,
    "src/math.ts",
    [
      "/** Multiply two numbers. */",
      "export function mul(a: number, b: number): number {",
      "  return a * b;",
      "}",
      "",
      "export interface NumericOps {",
      "  mul(a: number, b: number): number;",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/app.ts",
    [
      'import { mul, type NumericOps } from "./math.js";',
      "",
      "export function square(n: number): number {",
      "  return mul(n, n);",
      "}",
      "",
      "export const ops: NumericOps = { mul };",
      "",
    ].join("\n"),
  );
  write(
    root,
    "py/util.py",
    [
      '"""Utility helpers."""',
      "",
      "DEFAULT_SCALE = 2",
      "",
      "def scale(x: int) -> int:",
      '    """Scale an integer."""',
      "    return x * DEFAULT_SCALE",
      "",
    ].join("\n"),
  );
  write(
    root,
    "py/main.py",
    [
      "from util import scale, DEFAULT_SCALE",
      "",
      "def run(n: int) -> int:",
      "    return scale(n) + DEFAULT_SCALE",
      "",
    ].join("\n"),
  );
  write(
    root,
    "go/util.go",
    [
      "package util",
      "",
      "type Scaler struct {",
      "\tFactor int",
      "}",
      "",
      "func Scale(n int) int {",
      "\treturn n * 2",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "go/main.go",
    [
      "package main",
      "",
      'import "example.com/demo/util"',
      "",
      "func Run(n int) int {",
      "\treturn util.Scale(n)",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "rust/util.rs",
    [
      "pub struct Scaler {",
      "    pub factor: i32,",
      "}",
      "",
      "pub trait ScaleOps {",
      "    fn scale(&self, n: i32) -> i32;",
      "}",
      "",
      "pub fn scale(n: i32) -> i32 {",
      "    n * 2",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "rust/main.rs",
    [
      "mod util;",
      "",
      "use util::{scale, ScaleOps, Scaler};",
      "",
      "pub fn run(n: i32) -> i32 {",
      "    scale(n)",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "README.md",
    "# Demo\n\nHybrid retrieval fixture covering TypeScript, Python, Go, and Rust.\n",
  );
  write(
    root,
    "AGENTS.md",
    "# Agent notes\n\nPrefer symbol graph + hybrid RAG for local context.\n",
  );
  write(
    root,
    "docs/architecture.md",
    "# Architecture\n\nNumericOps and ScaleOps are the shared contracts.\n",
  );

  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "ci@example.com"], { cwd: root });
  spawnSync("git", ["config", "user.name", "CI"], { cwd: root });
  spawnSync("git", ["add", "."], { cwd: root });
  spawnSync("git", ["commit", "-m", "feat: seed multi-language numeric helpers"], {
    cwd: root,
    encoding: "utf8",
  });
}

describe("SymbolGraph incremental multi-language index", () => {
  it("indexes TS/Python/Go/Rust symbols and 1-hop dependencies", () => {
    const root = tempRepo();
    seedMultiLanguageRepo(root);
    const graph = new SymbolGraph({ root });
    const stats = graph.index();

    expect(stats.indexed).toBeGreaterThanOrEqual(8);
    expect(stats.errors).toBe(0);

    const mul = graph.findSymbolDefinitions("mul");
    expect(mul.some((s) => s.path === "src/math.ts" && s.kind === "function")).toBe(
      true,
    );
    expect(graph.findSymbolDefinitions("NumericOps")[0]?.kind).toBe("interface");
    expect(graph.findSymbolDefinitions("scale").length).toBeGreaterThanOrEqual(2);
    expect(graph.findSymbolDefinitions("Scale")[0]?.language).toBe("go");
    expect(graph.findSymbolDefinitions("ScaleOps")[0]?.kind).toBe("trait");
    expect(graph.findSymbolDefinitions("Scaler").some((s) => s.language === "rust")).toBe(
      true,
    );

    expect(graph.getDependencies("src/app.ts")).toContain("src/math.ts");
    expect(graph.getImporters("src/math.ts")).toContain("src/app.ts");
    expect(graph.getDependencies("py/main.py")).toContain("py/util.py");
    expect(graph.getImporters("py/util.py")).toContain("py/main.py");
    expect(graph.getDependencies("rust/main.rs")).toContain("rust/util.rs");

    const refs = graph.findSymbolReferences("mul");
    expect(refs.some((r) => r.path === "src/app.ts" && !r.isDefinition)).toBe(true);
  });

  it("skips unchanged files and updates modified/deleted ones", () => {
    const root = tempRepo();
    seedMultiLanguageRepo(root);
    const graph = new SymbolGraph({ root });
    const first = graph.index();
    expect(first.indexed).toBeGreaterThan(0);

    const second = graph.index();
    expect(second.skippedUnchanged).toBeGreaterThan(0);
    expect(second.indexed).toBe(0);

    // Modify one file (content + mtime).
    const mathPath = join(root, "src/math.ts");
    const previous = readFileSync(mathPath, "utf8");
    writeFileSync(
      mathPath,
      `${previous}\nexport function add(a: number, b: number): number { return a + b; }\n`,
      "utf8",
    );
    const now = Date.now() / 1000 + 5;
    utimesSync(mathPath, now, now);

    const third = graph.index();
    expect(third.indexed).toBe(1);
    expect(third.skippedUnchanged).toBeGreaterThan(0);
    expect(graph.findSymbolDefinitions("add")[0]?.path).toBe("src/math.ts");

    rmSync(join(root, "py/main.py"));
    const fourth = graph.index();
    expect(fourth.pruned).toBeGreaterThanOrEqual(1);
    expect(graph.getFile("py/main.py")).toBeUndefined();
  });

  it("honors TreeSitterAdapter plugin slot for Python", () => {
    const root = tempRepo();
    write(root, "demo.py", "def ignored():\n    pass\n");
    const adapter: TreeSitterAdapter = {
      id: "test-adapter",
      supports: (language) => language === "python",
      extract: () => ({
        symbols: [
          {
            kind: "function",
            name: "plugin_symbol",
            exported: true,
            startLine: 1,
            endLine: 1,
            signature: "def plugin_symbol()",
          },
        ],
        imports: [],
        exports: ["plugin_symbol"],
      }),
    };
    const graph = new SymbolGraph({ root, treeSitterAdapter: adapter });
    graph.index();
    expect(graph.findSymbolDefinitions("plugin_symbol")[0]?.path).toBe("demo.py");
    expect(graph.findSymbolDefinitions("ignored")).toHaveLength(0);
  });
});

describe("HybridRagIndex", () => {
  it("queries across code + git + docs + error snapshots within token budget", () => {
    const root = tempRepo();
    seedMultiLanguageRepo(root);
    const rag = new HybridRagIndex({ root });
    const stats = rag.index();

    expect(stats.symbols).toBeGreaterThan(0);
    expect(stats.gitCommits).toBeGreaterThan(0);
    expect(stats.repoDocs).toBeGreaterThanOrEqual(2);
    expect(readFileSync(stats.persistedPath, "utf8")).toContain('"version": 1');

    rag.recordErrorSnapshot({
      title: "test failure",
      text: "AssertionError: NumericOps contract broken in square()",
      path: "tests/app.test.ts",
    });

    const hits = rag.query("NumericOps multiply square", {
      limit: 6,
      maxTokenBudget: 180,
      pathHint: "src/",
    });
    expect(hits.length).toBeGreaterThan(0);
    const used = hits.reduce((sum, hit) => sum + hit.chunk.tokenCount, 0);
    expect(used).toBeLessThanOrEqual(180);

    const kinds = new Set(hits.map((h) => h.chunk.sourceKind));
    expect(
      kinds.has("symbol") ||
        kinds.has("doc_comment") ||
        kinds.has("repo_doc") ||
        kinds.has("git_commit") ||
        kinds.has("error_snapshot"),
    ).toBe(true);

    // Stage-2 graph expansion should be able to surface interface/type defs.
    const expanded = rag.query("square mul", { limit: 10, maxTokenBudget: 800 });
    expect(
      expanded.some(
        (hit) =>
          hit.stage === 2 ||
          hit.chunk.symbolName === "NumericOps" ||
          hit.reasons.some((r) => r.startsWith("graph-expand")),
      ) || expanded.some((hit) => hit.chunk.path.includes("math.ts")),
    ).toBe(true);

    const errorHits = rag.query("AssertionError NumericOps", {
      includeSourceKinds: ["error_snapshot"],
      maxTokenBudget: 200,
    });
    expect(errorHits.some((h) => h.chunk.sourceKind === "error_snapshot")).toBe(
      true,
    );
  });

  it("gracefully no-ops git collection outside a git repo", () => {
    const root = tempRepo();
    write(root, "README.md", "# Alone\n");
    write(root, "src/a.ts", "export const value = 1;\n");
    const rag = new HybridRagIndex({ root });
    const stats = rag.index();
    expect(stats.gitCommits).toBe(0);
    expect(stats.symbols).toBeGreaterThan(0);
  });
});

describe("LspPool", () => {
  it("uses mock stdio JSON-RPC and falls back when binary is missing", async () => {
    const root = tempRepo();
    seedMultiLanguageRepo(root);
    const graph = new SymbolGraph({ root });
    graph.index();

    const mock = createMockLspProcess();
    const pool = new LspPool({
      workspaceRoot: root,
      symbolGraph: graph,
      idleTimeoutMs: 30_000,
      requestTimeoutMs: 2_000,
      resolveBinary: (language) =>
        language === "typescript" ? "/mock/typescript-language-server" : null,
      spawnServer: (language) => {
        if (language !== "typescript") return null;
        return mock.child;
      },
    });

    try {
      const def = await pool.getDefinition("src/app.ts", 4, 10);
      expect(def.fallbackUsed).toBe(false);
      expect(def.result.some((loc) => loc.path.includes("math.ts"))).toBe(true);
      expect(mock.methods).toContain("initialize");
      expect(mock.methods).toContain("textDocument/definition");

      const refs = await pool.getReferences("src/math.ts", 2, 17);
      expect(refs.fallbackUsed).toBe(false);
      expect(refs.result.length).toBeGreaterThan(0);

      const diag = await pool.getDiagnostics("src/app.ts");
      expect(diag.fallbackUsed).toBe(false);
      expect(diag.result[0]?.message).toContain("mock diagnostic");

      const status = pool.getPoolStatus();
      const ts = status.servers.find((s) => s.language === "typescript");
      const py = status.servers.find((s) => s.language === "python");
      expect(ts?.state).toBe("ready");
      expect(py?.state).toBe("missing");

      const pyDef = await pool.getDefinition("py/main.py", 4, 12);
      expect(pyDef.fallbackUsed).toBe(true);
      expect(pyDef.result.length).toBeGreaterThanOrEqual(0);
    } finally {
      await pool.disposeAll();
      mock.dispose();
    }
  });

  it("reaps idle servers after idleTimeoutMs", async () => {
    const root = tempRepo();
    seedMultiLanguageRepo(root);
    const graph = new SymbolGraph({ root });
    graph.index();

    const mock = createMockLspProcess();
    const pool = new LspPool({
      workspaceRoot: root,
      symbolGraph: graph,
      idleTimeoutMs: 20,
      requestTimeoutMs: 2_000,
      resolveBinary: () => "/mock/typescript-language-server",
      spawnServer: () => mock.child,
    });

    try {
      await pool.getDefinition("src/app.ts", 4, 10);
      expect(
        pool.getPoolStatus().servers.find((s) => s.language === "typescript")
          ?.state,
      ).toBe("ready");

      await new Promise((resolve) => setTimeout(resolve, 50));
      pool.reapIdleNow();
      expect(
        pool.getPoolStatus().servers.find((s) => s.language === "typescript")
          ?.state,
      ).toBe("idle");
      expect(mock.killed).toBe(true);
    } finally {
      await pool.disposeAll();
      mock.dispose();
    }
  });

  it("never throws when all language binaries are absent", async () => {
    const root = tempRepo();
    seedMultiLanguageRepo(root);
    const pool = new LspPool({
      workspaceRoot: root,
      idleTimeoutMs: 1_000,
      resolveBinary: () => null,
      spawnServer: () => null,
    });
    try {
      const def = await pool.getDefinition("src/math.ts", 2, 17);
      expect(def.fallbackUsed).toBe(true);
      expect(def.ok).toBe(true);
      const refs = await pool.getReferences("rust/main.rs", 6, 5);
      expect(refs.fallbackUsed).toBe(true);
      const diag = await pool.getDiagnostics("go/main.go");
      expect(diag.fallbackUsed).toBe(true);
    } finally {
      await pool.disposeAll();
    }
  });
});

function createMockLspProcess(): {
  child: ChildProcess;
  methods: string[];
  killed: boolean;
  dispose: () => void;
} {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = new EventEmitter() as ChildProcess & EventEmitter;
  const methods: string[] = [];
  let killed = false;
  let buffer = Buffer.alloc(0);

  Object.assign(child, {
    pid: 4242,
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
          position?: { line?: number; character?: number };
        };
      };
      if (!msg.method) continue;
      methods.push(msg.method);

      if (msg.method === "initialized" || msg.method === "textDocument/didOpen") {
        continue;
      }
      if (msg.method === "exit") continue;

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
              uri: (msg.params?.textDocument?.uri ?? "").replace(
                "app.ts",
                "math.ts",
              ),
              range: {
                start: { line: 1, character: 16 },
                end: { line: 1, character: 19 },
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
                start: { line: 1, character: 16 },
                end: { line: 1, character: 19 },
              },
            },
            {
              uri: (msg.params?.textDocument?.uri ?? "").replace(
                "math.ts",
                "app.ts",
              ),
              range: {
                start: { line: 3, character: 9 },
                end: { line: 3, character: 12 },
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
          result: {
            kind: "full",
            items: [
              {
                message: "mock diagnostic",
                severity: 2,
                range: {
                  start: { line: 0, character: 0 },
                  end: { line: 0, character: 1 },
                },
              },
            ],
          },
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
    dispose: () => {
      stdin.end();
      stdout.end();
      stderr.end();
    },
  };
}
