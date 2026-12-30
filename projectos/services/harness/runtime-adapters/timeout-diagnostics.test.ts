import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { ClaudeCodeAdapter } from "./claude-code-adapter.js";
import type { SpawnImpl } from "./process-runner.js";
import { buildCliTimeoutDiagnostics } from "./timeout-diagnostics.js";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  pid: number | undefined = undefined;
  kill = vi.fn((signal?: NodeJS.Signals) => {
    queueMicrotask(() =>
      this.emit("close", signal === "SIGKILL" ? null : 1, signal ?? null),
    );
    return true;
  });
}

describe("buildCliTimeoutDiagnostics", () => {
  it("attaches analyzeCommandTimeout partial output diagnostics", () => {
    const report = buildCliTimeoutDiagnostics({
      label: "Codex CLI",
      command: "npx",
      args: ["vitest", "run"],
      stdout: " ✓ src/a.test.ts (1)\n ❯ src/b.test.ts (hanging)\n",
      stderr: "",
      elapsedMs: 30_000,
    });
    expect(report.message).toMatch(/timed out after 30000ms/);
    expect(report.hangDiagnostics.diagnosticBlock.length).toBeGreaterThan(0);
    expect(report.hangDiagnostics.elapsedMs).toBe(30_000);
  });
});

describe("adapter timeout hang diagnostics + SIGTERM→SIGKILL", () => {
  it("emits hang diagnostics on wall-clock timeout", async () => {
    const killSignals: NodeJS.Signals[] = [];
    const spawnImpl: SpawnImpl = () => {
      const child = new FakeChild();
      child.kill = vi.fn((signal?: NodeJS.Signals) => {
        if (signal) killSignals.push(signal);
        // Stay alive through SIGTERM so grace escalates to SIGKILL.
        if (signal === "SIGKILL") {
          queueMicrotask(() => child.emit("close", null, "SIGKILL"));
        }
        return true;
      });
      queueMicrotask(() => {
        child.stdout.write("# Subtest: hangs forever\n");
      });
      return child as unknown as ReturnType<SpawnImpl>;
    };

    const adapter = new ClaudeCodeAdapter({
      which: () => "/bin/claude",
      spawnImpl,
      persistSessions: false,
      defaultTimeoutMs: 30,
      killGraceMs: 20,
    });
    const result = await adapter.run({
      cwd: "/tmp/ws-timeout",
      prompt: "hang",
    });
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.hangDiagnostics?.diagnosticBlock).toBeTruthy();
    expect(result.errorMessage).toMatch(/timed out/i);
    expect(killSignals).toContain("SIGTERM");
    expect(killSignals).toContain("SIGKILL");
  });
});
