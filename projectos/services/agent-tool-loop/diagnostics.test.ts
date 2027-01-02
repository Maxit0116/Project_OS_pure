import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
  DEFAULT_DIAGNOSTICS_TIMEOUT_MS,
  detectDiagnosticsProjectMode,
  looksLikeEsmSource,
  parseNodeCheckDiagnostics,
  resolveNodeCheckTarget,
  parseTscDiagnostics,
  parseVitestDiagnostics,
  runDiagnosticsTool,
  runIncrementalDiagnostics,
  summarizeDiagnostics,
  type DiagnosticsCommandRunner,
  type StructuredDiagnostic,
} from "./tools/diagnostics.js";
import type { AgentToolExecutionContext } from "./types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-diag-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function ctxFor(
  root: string,
  signal?: AbortSignal,
): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj_test",
    runId: `run_${Math.random().toString(16).slice(2)}`,
    nodeId: "node_1",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src"],
      }),
      allowedReadPaths: ["src"],
    },
    permissionRules: [],
    ...(signal ? { signal } : {}),
  };
}

describe("parseTscDiagnostics", () => {
  it("parses classic tsc error lines into structured diagnostics", () => {
    const output = [
      "src/a.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/b.ts(2,1): warning TS6133: 'unused' is declared but its value is never read.",
      "something unrelated",
    ].join("\n");

    const parsed = parseTscDiagnostics(output, "/workspace");
    expect(parsed).toEqual([
      {
        path: "src/a.ts",
        line: 10,
        column: 5,
        severity: "error",
        message: "Type 'string' is not assignable to type 'number'.",
        source: "tsc",
        code: "TS2322",
      },
      {
        path: "src/b.ts",
        line: 2,
        column: 1,
        severity: "warning",
        message: "'unused' is declared but its value is never read.",
        source: "tsc",
        code: "TS6133",
      },
    ] satisfies StructuredDiagnostic[]);
  });

  it("parses colon-separated tsc diagnostics", () => {
    const parsed = parseTscDiagnostics(
      "lib/util.ts:44:9 - error TS2345: Argument of type 'number' is not assignable.",
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      path: "lib/util.ts",
      line: 44,
      column: 9,
      code: "TS2345",
      source: "tsc",
    });
  });
});

describe("parseVitestDiagnostics", () => {
  it("parses vitest failure locations and assertion messages", () => {
    const output = [
      " FAIL  src/math.test.ts > add",
      "AssertionError: expected 4 to be 5",
      " ❯ src/math.test.ts:12:5",
    ].join("\n");

    const parsed = parseVitestDiagnostics(output);
    expect(parsed.length).toBeGreaterThanOrEqual(1);
    expect(parsed[0]).toMatchObject({
      path: "src/math.test.ts",
      line: 12,
      column: 5,
      severity: "error",
      source: "vitest",
    });
    expect(parsed[0]?.message).toMatch(/expected 4 to be 5|FAIL/u);
  });

  it("falls back to FAIL headers when locations are absent", () => {
    const parsed = parseVitestDiagnostics("FAIL  src/broken.test.ts > suite");
    expect(parsed).toEqual([
      expect.objectContaining({
        path: "src/broken.test.ts",
        line: 1,
        source: "vitest",
      }),
    ]);
  });
});

describe("parseNodeCheckDiagnostics", () => {
  it("parses node --check SyntaxError output", () => {
    const output = [
      "/tmp/ws/src/app.js:2",
      "import { addNumbers } from './lib.js'",
      "         ^^^^^^^^^^",
      "",
      "SyntaxError: Unexpected token '{'",
    ].join("\n");
    const parsed = parseNodeCheckDiagnostics(output, "/tmp/ws", "src/app.js");
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      path: "src/app.js",
      line: 2,
      severity: "error",
      source: "node",
      code: "SyntaxError",
    });
    expect(parsed[0]?.message).toMatch(/Unexpected token/u);
  });
});

describe("detectDiagnosticsProjectMode", () => {
  it("selects typescript when tsconfig.json exists", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "tsconfig.json"), "{}\n", "utf8");
    expect(detectDiagnosticsProjectMode(root, ["src/a.ts"])).toBe("typescript");
  });

  it("selects node-check for plain JS without tsconfig", () => {
    const root = tempWorkspace();
    expect(detectDiagnosticsProjectMode(root, ["src/app.js", "src/lib.mjs"])).toBe(
      "node-check",
    );
  });

  it("skips typecheck spawn for .ts files without tsconfig", () => {
    const root = tempWorkspace();
    expect(detectDiagnosticsProjectMode(root, ["src/a.ts"])).toBe("skip");
  });
});

describe("looksLikeEsmSource / resolveNodeCheckTarget", () => {
  it("detects import/export ESM sources", () => {
    expect(looksLikeEsmSource("export const x = 1;\n")).toBe(true);
    expect(looksLikeEsmSource("import { a } from './a.js';\n")).toBe(true);
    expect(looksLikeEsmSource("const x = 1;\nmodule.exports = x;\n")).toBe(false);
  });

  it("rewrites ESM .js checks onto a temp .mjs copy for Node 22", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/app.js"), "export const x = {\n", "utf8");
    const resolved = resolveNodeCheckTarget({
      workspaceRoot: root,
      relativePath: "src/app.js",
    });
    expect(resolved.checkPath.endsWith(".mjs")).toBe(true);
    expect(resolved.cleanup).toBeTypeOf("function");
    // V26: copies live under the workspace so private /tmp tmpfs cannot hide them.
    expect(resolved.checkPath.startsWith(join(root, ".projectos", "tmp"))).toBe(
      true,
    );
    resolved.cleanup?.();
  });
});

describe("summarizeDiagnostics", () => {
  it("builds a compact actionable summary", () => {
    const summary = summarizeDiagnostics({
      paths: ["src/a.ts"],
      diagnostics: [
        {
          path: "src/a.ts",
          line: 3,
          column: 1,
          severity: "error",
          message: "boom",
          source: "tsc",
          code: "TS0000",
        },
      ],
      typecheck: {
        command: "tsc",
        args: [],
        exitCode: 2,
        stdout: "",
        stderr: "",
        durationMs: 12,
      },
    });
    expect(summary.ok).toBe(false);
    expect(summary.errorCount).toBe(1);
    expect(summary.summary).toMatch(/src\/a\.ts:3:1 boom/u);
  });
});

describe("run_diagnostics tool", () => {
  it("defaults to a strict 15s timeout budget", () => {
    expect(DEFAULT_DIAGNOSTICS_TIMEOUT_MS).toBe(15_000);
  });

  it("rejects path escape", async () => {
    const root = tempWorkspace();
    const result = await runDiagnosticsTool.execute(
      { paths: ["../secret.ts"], typecheck: true, test: false },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.content).toMatch(/contained workspace-relative path/u);
  });

  it("runs injectable typecheck/test commands and returns structured output", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "tsconfig.json"), "{}\n", "utf8");
    writeFileSync(join(root, "src/math.ts"), "export const n = 1;\n", "utf8");
    writeFileSync(
      join(root, "src/math.test.ts"),
      "import { n } from './math.ts';\nif (n !== 1) throw new Error('bad');\n",
      "utf8",
    );

    const runner: DiagnosticsCommandRunner = async ({ command, args }) => {
      if (command === "tsc" || args.includes("tsc") || args.some((a) => a.includes("tsc"))) {
        return {
          command,
          args: [...args],
          exitCode: 1,
          stdout:
            "src/math.ts(1,20): error TS2322: Type 'number' is not assignable to type 'string'.\n",
          stderr: "",
          durationMs: 5,
        };
      }
      return {
        command,
        args: [...args],
        exitCode: 1,
        stdout: [
          " FAIL  src/math.test.ts > n",
          "AssertionError: expected 1 to be 2",
          " ❯ src/math.test.ts:2:1",
        ].join("\n"),
        stderr: "",
        durationMs: 8,
      };
    };

    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/math.ts", "src/math.test.ts"],
      typecheck: true,
      test: true,
      timeoutMs: 5_000,
      ctx: ctxFor(root),
      runner,
    });

    expect(payload.ok).toBe(false);
    expect(payload.errorCount).toBeGreaterThanOrEqual(1);
    expect(
      payload.diagnostics.some(
        (item) => item.source === "tsc" && item.path.endsWith("src/math.ts"),
      ),
    ).toBe(true);
    expect(
      payload.diagnostics.some((item) => item.source === "vitest"),
    ).toBe(true);
    expect(payload.summary).toMatch(/error/u);
  });

  it("reports clean when injectable runners succeed", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "tsconfig.json"), "{}\n", "utf8");
    const runner: DiagnosticsCommandRunner = async ({ command, args }) => ({
      command,
      args: [...args],
      exitCode: 0,
      stdout: "",
      stderr: "",
      durationMs: 1,
    });

    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/ok.ts"],
      typecheck: true,
      test: false,
      timeoutMs: 5_000,
      ctx: ctxFor(root),
      runner,
    });

    expect(payload.ok).toBe(true);
    expect(payload.errorCount).toBe(0);
    expect(payload.diagnostics).toEqual([]);
  });

  it("completes fast on plain .js/.mjs workspaces without tsconfig (node --check)", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/app.js"),
      "import { add } from './lib.js';\nexport const total = add(1, 2);\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/lib.js"),
      "export function add(a, b) { return a + b; }\n",
      "utf8",
    );
    writeFileSync(join(root, "src/extra.mjs"), "export const ok = true;\n", "utf8");

    const started = Date.now();
    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/app.js", "src/lib.js", "src/extra.mjs"],
      typecheck: true,
      test: false,
      timeoutMs: 10_000,
      ctx: ctxFor(root),
      // Real default runner path exercises node --check (no injectable mock).
    });
    const elapsed = Date.now() - started;

    expect(payload.mode).toBe("node-check");
    expect(payload.ok).toBe(true);
    expect(payload.errorCount).toBe(0);
    expect(elapsed).toBeLessThan(10_000);
  });

  it("returns syntax diagnostics from node --check on broken JS", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/broken.js"), "export const x = {\n", "utf8");

    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/broken.js"],
      typecheck: true,
      test: false,
      timeoutMs: 10_000,
      ctx: ctxFor(root),
    });

    expect(payload.mode).toBe("node-check");
    expect(payload.ok).toBe(false);
    expect(
      payload.diagnostics.some(
        (item) => item.source === "node" && item.path.endsWith("src/broken.js"),
      ),
    ).toBe(true);
  });

  it("catches ESM .js syntax errors even when Node 22 --check would exit 0", async () => {
    const root = tempWorkspace();
    // Node 22 `node --check broken-import.js` returns 0 for this ESM source.
    writeFileSync(
      join(root, "src/broken-import.js"),
      "import { add from './lib.js';\nexport const n = 1;\n",
      "utf8",
    );

    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/broken-import.js"],
      typecheck: true,
      test: false,
      timeoutMs: 10_000,
      ctx: ctxFor(root),
    });

    expect(payload.mode).toBe("node-check");
    expect(payload.ok).toBe(false);
    expect(
      payload.diagnostics.some(
        (item) =>
          item.source === "node" && item.path.endsWith("src/broken-import.js"),
      ),
    ).toBe(true);
  });

  it("never spawns tsc/npx when tsconfig.json is missing", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/app.js"), "export const n = 1;\n", "utf8");

    const commands: string[] = [];
    const runner: DiagnosticsCommandRunner = async ({ command, args }) => {
      commands.push([command, ...args].join(" "));
      return {
        command,
        args: [...args],
        exitCode: 0,
        stdout: "",
        stderr: "",
        durationMs: 1,
      };
    };

    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/app.js"],
      typecheck: true,
      test: false,
      timeoutMs: 5_000,
      ctx: ctxFor(root),
      runner,
    });

    expect(payload.mode).toBe("node-check");
    expect(commands.some((cmd) => /\btsc\b|npx/u.test(cmd))).toBe(false);
    expect(commands.some((cmd) => cmd.includes("--check"))).toBe(true);
  });

  it("honors AbortSignal cancellation before/during diagnostics", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/app.js"), "export const n = 1;\n", "utf8");
    const controller = new AbortController();
    controller.abort();

    const runner: DiagnosticsCommandRunner = async ({ command, args, signal }) => {
      if (signal?.aborted) {
        return {
          command,
          args: [...args],
          exitCode: null,
          stdout: "",
          stderr: "aborted",
          durationMs: 0,
          cancelled: true,
          blocked: true,
        };
      }
      return {
        command,
        args: [...args],
        exitCode: 0,
        stdout: "",
        stderr: "",
        durationMs: 1,
      };
    };

    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/app.js"],
      typecheck: true,
      test: false,
      timeoutMs: 5_000,
      ctx: ctxFor(root, controller.signal),
      runner,
    });

    expect(payload.ok).toBe(false);
    expect(
      payload.typecheck?.cancelled === true ||
        payload.summary.includes("cancelled") ||
        payload.diagnostics.some((item) => /cancel/i.test(item.message)),
    ).toBe(true);
  });

  it("surfaces timedOut when the runner reports a timeout", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/app.js"), "export const n = 1;\n", "utf8");

    const runner: DiagnosticsCommandRunner = async ({ command, args }) => ({
      command,
      args: [...args],
      exitCode: null,
      stdout: "",
      stderr: "wall-clock timeout",
      durationMs: 15_000,
      timedOut: true,
    });

    const { payload } = await runIncrementalDiagnostics({
      workspaceRoot: root,
      paths: ["src/app.js"],
      typecheck: true,
      test: false,
      timeoutMs: 1_000,
      ctx: ctxFor(root),
      runner,
    });

    expect(payload.ok).toBe(false);
    expect(payload.typecheck?.timedOut).toBe(true);
    expect(payload.summary).toMatch(/timed out/u);
  });
});
