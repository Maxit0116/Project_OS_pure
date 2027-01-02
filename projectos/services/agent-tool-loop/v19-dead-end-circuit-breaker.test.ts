/**
 * Path C V19 — dead-end circuit breaker, TS diagnostics at line 1, pipefail,
 * JS DiffVerifier, and 6-primitive golden surface.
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
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
  disposeAllTsLanguageServices,
  TS_DIAGNOSTICS_BLOCK_HEADER,
  withBashPipefail,
} from "../harness/index.js";
import {
  prepareCommandWithHangGuards,
  prepareCommandWithPipefail,
} from "../harness/os-sandbox-runner.js";
import { createGoldenTools, GOLDEN_TOOL_NAMES, OPTIONAL_CODE_INTEL_TOOL_NAME } from "./index.js";
import { editFileTool } from "./tools/edit-file.js";
import { writeFileTool } from "./tools/write-file.js";
import type { AgentToolExecutionContext } from "./types.js";
import {
  createDeadEndCircuitBreaker,
  normalizeEditSignature,
} from "./watchdog/dead-end-circuit-breaker.js";
import {
  isFakeTscStub,
  runWorkspaceVerification,
} from "./verifier/workspace-verification.js";

const roots: string[] = [];

function tempWorkspace(prefix = "pos-v19-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src", "."],
    }),
    allowedReadPaths: ["src", "."],
  };
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_v19",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: policyForSrc(),
    permissionRules: [],
  };
}

afterEach(() => {
  disposeAllTsLanguageServices();
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("V19 golden tool surface", () => {
  it("defaults to 6 golden primitives; code_intel opt-in via enableCodeIntel", () => {
    const names = createGoldenTools().map((t) => t.name);
    expect(names).toEqual([...GOLDEN_TOOL_NAMES]);
    expect(names).toHaveLength(6);
    expect(names).not.toContain(OPTIONAL_CODE_INTEL_TOOL_NAME);

    const withIntel = createGoldenTools({ enableCodeIntel: true }).map(
      (t) => t.name,
    );
    expect(withIntel).toContain(OPTIONAL_CODE_INTEL_TOOL_NAME);
    expect(withIntel).toHaveLength(7);
  });
});

describe("V19 identical / no-op edit_file circuit breaker", () => {
  it("hard-blocks the 2nd identical edit_file and surfaces line-1 [TS Diagnostics]", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "bundler",
          strict: true,
          exactOptionalPropertyTypes: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ["src/**/*.ts"],
      }),
      "utf8",
    );
    writeFileSync(
      join(root, "src/bad.ts"),
      "export const n = 1;\n",
      "utf8",
    );

    const breaker = createDeadEndCircuitBreaker({ identicalEditThreshold: 2 });
    const args = {
      path: "src/bad.ts",
      old_string: "export const n = 1;",
      new_string: "export const n: number = 'bad';",
    };

    const first = await editFileTool.execute(args, ctxFor(root));
    expect(first.ok).toBe(true);
    expect(first.content.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(true);
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: args,
      ok: true,
      content: first.content,
    });

    const block = breaker.maybeBlockEdit({
      toolName: "edit_file",
      arguments: args,
      workspaceRoot: root,
    });
    expect(block).not.toBeNull();
    expect(block!.blocked).toBe(true);
    expect(block!.content).toMatch(/Dead-end circuit breaker/i);
    expect(block!.content).toMatch(/identical/i);
    expect(block!.content.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER) || block!.content.includes(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(true);
    expect(block!.content).toMatch(/Current file snippet/i);
    expect(normalizeEditSignature("edit_file", args)).toBe(
      normalizeEditSignature("edit_file", { ...args }),
    );
  });

  it("allows a different edit after a blocked duplicate", () => {
    const breaker = createDeadEndCircuitBreaker({ identicalEditThreshold: 2 });
    const a = { path: "src/a.ts", old_string: "a", new_string: "b" };
    const b = { path: "src/a.ts", old_string: "a", new_string: "c" };
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: a,
      ok: true,
      content: "ok",
    });
    expect(
      breaker.maybeBlockEdit({
        toolName: "edit_file",
        arguments: a,
        workspaceRoot: tempWorkspace(),
      }),
    ).not.toBeNull();
    expect(
      breaker.maybeBlockEdit({
        toolName: "edit_file",
        arguments: b,
        workspaceRoot: tempWorkspace(),
      }),
    ).toBeNull();
  });
});

describe("V19 repetitive failing bash circuit breaker", () => {
  it("emits a trailing user pivot after ≥3 identical failing probes (KV prefix untouched)", () => {
    const breaker = createDeadEndCircuitBreaker({
      repetitiveBashThreshold: 3,
    });
    const args = { command: "node --test test.mjs | tail -n 20" };
    const pivots = [];
    for (let i = 0; i < 3; i += 1) {
      pivots.push(
        breaker.observeBashResult({
          toolName: "bash",
          arguments: args,
          ok: false,
          isError: true,
          content: `fail at 2026-12-31T0${i}:00:00.000Z exit 1`,
          turn: i + 1,
        }),
      );
    }
    expect(pivots[0]).toBeNull();
    expect(pivots[1]).toBeNull();
    expect(pivots[2]?.kind).toBe("pivot");
    expect(pivots[2]?.userMessage).toMatch(/Stop re-running the same failing/i);
    expect(pivots[2]?.userMessage).toMatch(/git/i);
    // Nudge is a user message string — never a system role rewrite.
    expect(pivots[2]?.userMessage).not.toMatch(/^system:/i);
  });

  it("resets bash streak after an intervening file edit", () => {
    const breaker = createDeadEndCircuitBreaker({
      repetitiveBashThreshold: 3,
    });
    const args = { command: "npm test" };
    breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: false,
      isError: true,
      content: "fail A",
      turn: 1,
    });
    breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: false,
      isError: true,
      content: "fail A",
      turn: 2,
    });
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "1", new_string: "2" },
      ok: true,
      content: "ok",
    });
    const third = breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: false,
      isError: true,
      content: "fail A",
      turn: 3,
    });
    expect(third).toBeNull();
    expect(breaker.getBashFailStreak()).toBe(1);
  });
});

describe("V19 [TS Diagnostics] prepended at line 1", () => {
  it("places diagnostics before any edit summary / diff", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ["src/**/*.ts"],
      }),
      "utf8",
    );
    writeFileSync(join(root, "src/x.ts"), "export const n = 1;\n", "utf8");
    const result = await editFileTool.execute(
      {
        path: "src/x.ts",
        old_string: "export const n = 1;",
        new_string: "export const n: number = 'bad';",
      },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    const firstLine = result.content.split(/\r?\n/u)[0];
    expect(firstLine).toBe(TS_DIAGNOSTICS_BLOCK_HEADER);
    expect(result.content.indexOf(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(0);
    expect(result.content.indexOf("edit_file")).toBeGreaterThan(
      result.content.indexOf(TS_DIAGNOSTICS_BLOCK_HEADER),
    );
  });

  it("write_file also starts with [TS Diagnostics] when dirty", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, skipLibCheck: true },
        include: ["src/**/*.ts"],
      }),
      "utf8",
    );
    const result = await writeFileTool.execute(
      {
        path: "src/y.ts",
        contents: "export const y: number = 'nope';\n",
      },
      ctxFor(root),
    );
    expect(result.content.startsWith(TS_DIAGNOSTICS_BLOCK_HEADER)).toBe(true);
  });
});

describe("V19 set -o pipefail in shell sandbox", () => {
  it("withBashPipefail prefixes scripts idempotently", () => {
    expect(withBashPipefail("false | tail")).toBe("set -o pipefail; false | tail");
    expect(withBashPipefail("set -o pipefail; false | tail")).toBe(
      "set -o pipefail; false | tail",
    );
  });

  it("prepareCommandWithPipefail injects into bash -lc", () => {
    const prepared = prepareCommandWithPipefail({
      command: "/bin/bash",
      args: ["-lc", "false | tail -n 1"],
      timeoutMs: 5_000,
    });
    expect(prepared.args[1]).toMatch(/^set -o pipefail;/);
  });

  it("prepareCommandWithHangGuards keeps pipefail and leaves sh alone", () => {
    const bash = prepareCommandWithHangGuards({
      command: "/bin/bash",
      args: ["-lc", "false | cat"],
      timeoutMs: 5_000,
    });
    expect(bash.args.at(-1)).toMatch(/set -o pipefail;/);

    const sh = prepareCommandWithHangGuards({
      command: "/bin/sh",
      args: ["-c", "false | cat"],
      timeoutMs: 5_000,
    });
    expect(sh.args.at(-1)).not.toMatch(/pipefail/);
  });

  it("pipefail makes false | tail report non-zero via bash -lc", async () => {
    const { spawn } = await import("node:child_process");
    const exitCode = await new Promise<number | null>((resolve) => {
      const child = spawn(
        "/bin/bash",
        ["-lc", withBashPipefail("false | tail -n 1")],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      child.on("close", (code) => resolve(code));
    });
    expect(exitCode).not.toBe(0);
  });
});

describe("V19 JS/non-TS DiffVerifier (node --check)", () => {
  it("runs node --check after a final edit to server.mjs without tsconfig", async () => {
    const root = tempWorkspace("pos-v19-js-");
    writeFileSync(
      join(root, "server.mjs"),
      "export function ok() { return 1 }\n",
      "utf8",
    );
    writeFileSync(
      join(root, "test.mjs"),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { ok } from './server.mjs';",
        "test('ok', () => { assert.equal(ok(), 1); });",
        "",
      ].join("\n"),
      "utf8",
    );

    // Broken syntax should fail DiffVerifier via node --check / in-process parse.
    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      fallbackDiffs: [
        {
          path: "server.mjs",
          diff: "-export function ok() { return 1 }\n+export function ok( { return 1 }\n",
        },
      ],
      typecheck: true,
      runTests: true,
      verificationCache: false,
      runner: async ({ command, args }) => {
        if (command === process.execPath && args[0] === "--check") {
          // Simulate syntax failure for the broken file.
          return {
            exitCode: 1,
            stdout: "",
            stderr: `${args[1]}:1\nSyntaxError: Unexpected token '{'\n`,
            durationMs: 5,
          };
        }
        // Tests
        return {
          exitCode: 0,
          stdout: "ok",
          stderr: "",
          durationMs: 5,
        };
      },
    });

    expect(report.passed).toBe(false);
    expect(report.typecheckErrors.length).toBeGreaterThan(0);
    expect(report.notes?.some((n) => /js syntax check|node --check/i.test(n))).toBe(
      true,
    );
  });

  it("rejects fake tsc stubs that only print 1/ok", () => {
    const root = tempWorkspace("pos-v19-tsc-");
    const stub = join(root, "tsc");
    writeFileSync(stub, "#!/bin/sh\necho 1\n", { mode: 0o755 });
    expect(isFakeTscStub(stub)).toBe(true);
    writeFileSync(stub, "#!/usr/bin/env node\nconsole.log(1)\n", {
      mode: 0o755,
    });
    expect(isFakeTscStub(stub)).toBe(true);
    writeFileSync(
      stub,
      "#!/usr/bin/env node\nrequire('typescript/lib/tsc.js');\n",
      { mode: 0o755 },
    );
    expect(isFakeTscStub(stub)).toBe(false);
  });
});
