import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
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

function ctxFor(root: string): AgentToolExecutionContext {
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
});
