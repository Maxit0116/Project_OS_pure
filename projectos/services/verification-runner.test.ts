import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { VerificationRunner } from "./verification-runner.js";

describe("VerificationRunner", () => {
  it("executes structured argv without a shell", async () => {
    const runner = new VerificationRunner();
    const [result] = await runner.run([{
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      timeoutMs: 2_000,
    }], resolve("."));

    expect(result).toMatchObject({
      status: "passed",
      exitCode: 0,
      timedOut: false,
    });
  });

  it("fails timed-out commands and caps captured output", async () => {
    const runner = new VerificationRunner();
    const [outputResult, timeoutResult] = await runner.run([
      {
        command: process.execPath,
        args: ["-e", "process.stdout.write('x'.repeat(70000))"],
        timeoutMs: 2_000,
      },
      {
        command: process.execPath,
        args: ["-e", "setTimeout(() => {}, 5000)"],
        timeoutMs: 100,
      },
    ], resolve("."));

    expect(outputResult).toMatchObject({ status: "passed", outputTruncated: true });
    expect(timeoutResult).toMatchObject({ status: "failed", timedOut: true });
  });

  it("blocks verification denied by permissions.json", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-verify-deny-"));
    mkdirSync(join(root, ".projectos"), { recursive: true });
    writeFileSync(
      join(root, ".projectos", "permissions.json"),
      JSON.stringify({
        version: "0.1.0",
        rules: [{ effect: "deny", tool: "run_verification" }],
      }),
      "utf8",
    );
    const runner = new VerificationRunner();
    await expect(runner.run([{
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      timeoutMs: 2_000,
    }], root)).rejects.toMatchObject({ code: "tool_policy_denied" });
  });

  it("runs an approved command inside a project subdirectory", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-verify-subdir-"));
    mkdirSync(join(root, "backend", "app"), { recursive: true });
    writeFileSync(join(root, "backend", "app", "marker.txt"), "subdir-ok\n");
    const runner = new VerificationRunner();
    const [result] = await runner.run([{
      command: process.execPath,
      args: [
        "-e",
        "process.stdout.write(require('fs').readFileSync('app/marker.txt','utf8') + process.cwd())",
      ],
      timeoutMs: 5_000,
      cwd: "backend",
    }], root);

    expect(result).toMatchObject({ status: "passed", exitCode: 0 });
    expect(result.output).toContain("subdir-ok");
    expect(result.output).toContain(realpathSync(join(root, "backend")));
  });

  it("rejects subdirectory cwd that escapes the project", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-verify-escape-"));
    mkdirSync(join(root, "backend"), { recursive: true });
    const outside = mkdtempSync(join(tmpdir(), "pos-verify-outside-"));
    symlinkSync(outside, join(root, "escape"));
    const runner = new VerificationRunner();
    const [result] = await runner.run([{
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      timeoutMs: 2_000,
      cwd: "escape",
    }], root);

    expect(result.status).toBe("failed");
    expect(result.output).toContain("shell_cwd_invalid");
    expect(result.output).toContain("leads outside the project");
  });
});
