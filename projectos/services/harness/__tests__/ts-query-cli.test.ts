import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  queryTypeScriptProject,
  runTsQueryCli,
  tsQueryHintWhenRelevant,
  TS_QUERY_CLI_HINT,
} from "../ts-query-cli.js";

function writeFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-ts-query-"));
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
  );
  mkdirSync(join(root, "src"), { recursive: true });

  writeFileSync(
    join(root, "src", "types.ts"),
    [
      "export interface WorkerOptions {",
      "  concurrency: number;",
      "  signal?: AbortSignal;",
      "}",
      "",
      "export type TaskId = string;",
      "",
      "export class PoolError extends Error {",
      "  constructor(message: string) {",
      "    super(message);",
      "  }",
      "}",
      "",
    ].join("\n"),
  );

  writeFileSync(
    join(root, "src", "pool.ts"),
    [
      'import type { WorkerOptions, TaskId } from "./types.ts";',
      'import { PoolError } from "./types.ts";',
      "",
      "export function createPool(options: WorkerOptions) {",
      "  const concurrency = options.concurrency;",
      "  if (concurrency < 1) throw new PoolError('bad concurrency');",
      "  return {",
      "    submit(task: (signal: AbortSignal) => Promise<unknown>, id?: TaskId) {",
      "      void id;",
      "      return task(options.signal ?? new AbortController().signal);",
      "    },",
      "  };",
      "}",
      "",
      "export function drainAll(pools: ReturnType<typeof createPool>[]): Promise<void> {",
      "  void pools;",
      "  return Promise.resolve();",
      "}",
      "",
    ].join("\n"),
  );

  writeFileSync(
    join(root, "src", "broken.ts"),
    [
      'import { createPool } from "./pool.ts";',
      "",
      "// Intentional type errors for diag coverage",
      "const pool = createPool({ concurrency: \"nope\" });",
      "export const missing: string = 123;",
      "export const alsoBad: number = \"x\";",
      "void pool;",
      "",
    ].join("\n"),
  );

  return root;
}

describe("ts-query-cli (V9-3)", () => {
  it("lists exported/top-level symbols with line numbers and signatures", () => {
    const root = writeFixture();
    const result = queryTypeScriptProject({
      workspaceRoot: root,
      command: "symbols",
      target: "src/types.ts",
    });

    expect(result.ok).toBe(true);
    expect(result.elapsedMs).toBeLessThan(5000);
    const names = (result.symbols ?? []).map((s) => s.name);
    expect(names).toContain("WorkerOptions");
    expect(names).toContain("TaskId");
    expect(names).toContain("PoolError");

    const iface = result.symbols!.find((s) => s.name === "WorkerOptions");
    expect(iface?.kind).toBe("interface");
    expect(iface?.exported).toBe(true);
    expect(iface?.line).toBeGreaterThan(0);
    expect(result.text).toMatch(/interface WorkerOptions/);
  });

  it("lists functions from pool.ts", () => {
    const root = writeFixture();
    const result = queryTypeScriptProject({
      workspaceRoot: root,
      command: "symbols",
      target: "src/pool.ts",
    });
    expect(result.ok).toBe(true);
    const names = (result.symbols ?? []).map((s) => s.name);
    expect(names).toContain("createPool");
    expect(names).toContain("drainAll");
    const fn = result.symbols!.find((s) => s.name === "createPool");
    expect(fn?.kind).toBe("function");
    expect(fn?.signature.length).toBeGreaterThan(0);
  });

  it("finds semantic definition + references without string-grep false positives", () => {
    const root = writeFixture();
    // Add a decoy comment/string that would fool grep
    writeFileSync(
      join(root, "src", "decoy.ts"),
      [
        "// createPool should not match as a reference",
        'const note = "createPool is great";',
        'import { createPool } from "./pool.ts";',
        "export const p = createPool({ concurrency: 2 });",
        "",
      ].join("\n"),
    );

    const result = queryTypeScriptProject({
      workspaceRoot: root,
      command: "refs",
      target: "createPool",
    });

    expect(result.ok).toBe(true);
    expect(result.definition).toBeTruthy();
    expect(result.definition!.file.replace(/\\/g, "/")).toMatch(/pool\.ts$/);
    expect(result.references!.length).toBeGreaterThan(0);

    // Decoy string line must not appear as a reference site
    const snippets = result.references!.map((r) => r.snippet);
    expect(snippets.some((s) => s.includes('"createPool is great"'))).toBe(
      false,
    );

    // Real import / call sites should appear
    const files = result.references!.map((r) => r.file.replace(/\\/g, "/"));
    expect(files.some((f) => f.endsWith("decoy.ts"))).toBe(true);
    expect(result.text).toMatch(/definition:/);
    expect(result.text).toMatch(/references:/);
  });

  it("reports targeted TypeScript diagnostics in compact form", () => {
    const root = writeFixture();
    const result = queryTypeScriptProject({
      workspaceRoot: root,
      command: "diag",
      target: "src/broken.ts",
    });

    expect(result.ok).toBe(true);
    expect(result.diagnostics!.length).toBeGreaterThan(0);
    const codes = result.diagnostics!.map((d) => d.code);
    expect(codes.some((c) => c.startsWith("TS"))).toBe(true);
    expect(result.text).toMatch(/src\/broken\.ts:\d+:\d+ TS\d+:/);
    // Must stay compact
    expect(result.text.split("\n").length).toBeLessThan(50);
  });

  it("caps diagnostics cleanly when maxResults is small", () => {
    const root = writeFixture();
    const result = queryTypeScriptProject({
      workspaceRoot: root,
      command: "diag",
      target: "src/broken.ts",
      maxResults: 1,
    });
    expect(result.ok).toBe(true);
    expect(result.diagnostics!.length).toBe(1);
    expect(result.truncated).toBe(true);
    expect(result.text).toMatch(/truncated/);
  });

  it("returns a structured error when tsconfig is missing", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-ts-query-empty-"));
    const result = queryTypeScriptProject({
      workspaceRoot: root,
      command: "symbols",
      target: "a.ts",
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/tsconfig/i);
  });

  it("exposes an optional hint only when relevant", () => {
    expect(tsQueryHintWhenRelevant({})).toBe("");
    expect(tsQueryHintWhenRelevant({ hasTsconfig: true })).toBe(
      TS_QUERY_CLI_HINT,
    );
    expect(tsQueryHintWhenRelevant({ filePath: "src/a.ts" })).toBe(
      TS_QUERY_CLI_HINT,
    );
    expect(
      tsQueryHintWhenRelevant({ prompt: "please fix the typescript error" }),
    ).toBe(TS_QUERY_CLI_HINT);
    expect(tsQueryHintWhenRelevant({ prompt: "rename the button" })).toBe("");
  });

  it("CLI entry prints usage and rejects unknown commands", () => {
    const logs: string[] = [];
    const errs: string[] = [];
    const log = console.log;
    const err = console.error;
    console.log = (msg?: unknown) => {
      logs.push(String(msg));
    };
    console.error = (msg?: unknown) => {
      errs.push(String(msg));
    };
    try {
      expect(runTsQueryCli([])).toBe(1);
      expect(logs.join("\n")).toMatch(/Usage:/);
      expect(runTsQueryCli(["nope"])).toBe(1);
      expect(errs.join("\n")).toMatch(/Unknown command/);
    } finally {
      console.log = log;
      console.error = err;
    }
  });

  it("CLI symbols path works against a real fixture", () => {
    const root = writeFixture();
    const logs: string[] = [];
    const log = console.log;
    console.log = (msg?: unknown) => {
      logs.push(String(msg));
    };
    try {
      const code = runTsQueryCli(
        ["symbols", "src/types.ts", "--root", root],
        root,
      );
      expect(code).toBe(0);
      expect(logs.join("\n")).toMatch(/WorkerOptions/);
    } finally {
      console.log = log;
    }
  });

  it("completes symbols+refs+diag under a practical latency budget", () => {
    const root = writeFixture();
    const t0 = Date.now();
    queryTypeScriptProject({
      workspaceRoot: root,
      command: "symbols",
      target: "src/pool.ts",
    });
    queryTypeScriptProject({
      workspaceRoot: root,
      command: "refs",
      target: "PoolError",
    });
    queryTypeScriptProject({
      workspaceRoot: root,
      command: "diag",
      target: "src/broken.ts",
    });
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});
