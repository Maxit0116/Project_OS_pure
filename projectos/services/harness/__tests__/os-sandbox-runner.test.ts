import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExecCommand } from "../../../contracts/exec-command.js";
import { withNodeTestTimeout } from "../hang-diagnostics.js";
import {
  DEFAULT_NODE_TEST_TIMEOUT_MS,
  prepareCommandWithNodeTestTimeout,
  runOsSandboxedCommand,
} from "../os-sandbox-runner.js";

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function cmd(
  command: string,
  args: string[],
  timeoutMs = 30_000,
): ExecCommand {
  return { command, args, timeoutMs };
}

describe("prepareCommandWithNodeTestTimeout", () => {
  it("injects --test-timeout=15000 into bare node --test argv", () => {
    const prepared = prepareCommandWithNodeTestTimeout(
      cmd(process.execPath, ["--test", "pool.test.js"]),
    );
    expect(prepared.args).toContain("--test-timeout=15000");
    expect(prepared.args.indexOf("--test-timeout=15000")).toBe(
      prepared.args.indexOf("--test") + 1,
    );
    expect(DEFAULT_NODE_TEST_TIMEOUT_MS).toBe(15_000);
  });

  it("injects into node --experimental-strip-types --test invocations", () => {
    const prepared = prepareCommandWithNodeTestTimeout(
      cmd("node", ["--experimental-strip-types", "--test", "t.ts"]),
    );
    expect(prepared.args).toEqual([
      "--experimental-strip-types",
      "--test",
      "--test-timeout=15000",
      "t.ts",
    ]);
  });

  it("respects an explicit user --test-timeout=...", () => {
    const prepared = prepareCommandWithNodeTestTimeout(
      cmd("node", ["--test", "--test-timeout=5000", "t.js"]),
    );
    expect(prepared.args).toEqual([
      "--test",
      "--test-timeout=5000",
      "t.js",
    ]);
    expect(prepared.args.filter((a) => a.startsWith("--test-timeout"))).toHaveLength(
      1,
    );
  });

  it("injects into bash -lc 'node --test …' script strings", () => {
    const prepared = prepareCommandWithNodeTestTimeout(
      cmd("/bin/bash", ["-lc", "node --test ./concurrency.test.js"]),
    );
    expect(prepared.args[1]).toBe(
      "node --test --test-timeout=15000 ./concurrency.test.js",
    );
  });

  it("leaves non-node-test commands unchanged", () => {
    const npm = cmd("npm", ["test"]);
    expect(prepareCommandWithNodeTestTimeout(npm)).toEqual(npm);
    const pytest = cmd("python3", ["-m", "pytest", "-q"]);
    expect(prepareCommandWithNodeTestTimeout(pytest)).toEqual(pytest);
  });

  it("honors a custom nodeTestTimeoutMs override", () => {
    const prepared = prepareCommandWithNodeTestTimeout(
      cmd("node", ["--test", "a.js"]),
      12_000,
    );
    expect(prepared.args).toContain("--test-timeout=12000");
  });

  it("V12-2: preserves multiline heredoc newlines in bash -lc scripts", () => {
    const heredoc = [
      "cat <<'EOF' > out.txt",
      "line1",
      "line2",
      "EOF",
    ].join("\n");
    const prepared = prepareCommandWithNodeTestTimeout(
      cmd("/bin/bash", ["-lc", heredoc]),
    );
    expect(prepared.args[1]).toBe(heredoc);
    expect(prepared.args[1]).toContain("\nline1\nline2\n");

    // node --test wrapped in a heredoc-bearing script must keep newlines.
    const nodeHeredoc = [
      "node --test <<'EOF'",
      "import test from 'node:test';",
      "test('ok', () => {});",
      "EOF",
    ].join("\n");
    const preparedNode = prepareCommandWithNodeTestTimeout(
      cmd("/bin/bash", ["-lc", nodeHeredoc]),
    );
    expect(preparedNode.args[1]).toContain("\n");
    expect(preparedNode.args[1]).toContain("--test-timeout=15000");
    expect(preparedNode.args[1]?.split("\n")[0]).toBe(
      "node --test --test-timeout=15000 <<'EOF'",
    );
  });
});

describe("V12-2 heredoc end-to-end via withNodeTestTimeout + os-sandbox-runner", () => {
  it("writes multiline file contents through a real bash heredoc", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-heredoc-"));
    tempRoots.push(root);

    const heredoc = [
      "cat <<'EOF' > out.txt",
      "line1",
      "line2",
      "EOF",
    ].join("\n");

    // Prove the timeout helper leaves non-node-test heredocs intact.
    expect(withNodeTestTimeout(heredoc, 15_000)).toBe(heredoc);

    const result = await runOsSandboxedCommand({
      cwd: root,
      command: {
        command: "/bin/bash",
        args: ["-lc", heredoc],
        timeoutMs: 5_000,
      },
      approvalResolved: true,
    });

    expect(result.blocked).toBeFalsy();
    expect(result.status).toBe("passed");
    // V19: hang guards also inject `set -o pipefail` (prefix only — heredoc intact).
    expect(result.command.args[1]).toBe(`set -o pipefail; ${heredoc}`);
    expect(readFileSync(join(root, "out.txt"), "utf8")).toBe("line1\nline2\n");
  });
});

describe("runOsSandboxedCommand hang diagnostics glue", () => {
  it("attaches analyzeCommandTimeout when a sandboxed command times out", async () => {
    vi.resetModules();
    vi.doMock("../shell-sandbox.js", () => ({
      runSandboxedCommand: vi.fn(async (input: { command: ExecCommand }) => ({
        command: input.command,
        status: "failed" as const,
        exitCode: null,
        durationMs: 15_100,
        timedOut: true,
        outputTruncated: false,
        stdout: ["# Subtest: unsettled drain", "ok 1 - earlier"].join("\n"),
        stderr: "",
        output: "# Subtest: unsettled drain\nok 1 - earlier",
        sandbox: {
          decision: "allow" as const,
          reasons: [],
          softOnly: true,
          isolationMode: "soft",
          platform: "linux" as const,
        },
      })),
    }));

    const { runOsSandboxedCommand } = await import("../os-sandbox-runner.js");
    const result = await runOsSandboxedCommand({
      command: cmd("node", ["--test", "hang.js"]),
      cwd: process.cwd(),
    });

    expect(result.timedOut).toBe(true);
    expect(result.command.args).toContain("--test-timeout=15000");
    expect(result.hangDiagnostics?.unfinishedTest).toMatch(/unsettled drain/i);
    expect(result.output).toMatch(/hang \/ timeout diagnostic/);
    expect(result.output).toMatch(/--test-timeout/);
  });
});
