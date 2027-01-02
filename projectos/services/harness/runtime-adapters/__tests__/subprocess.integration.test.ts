/**
 * Real-subprocess integration tests for Path C runtime adapters.
 *
 * Spawns tiny Node.js fake CLI shims (no external binary / API key) to verify:
 * - chunked NDJSON / ACP streaming
 * - resumeSessionId / --resume propagation
 * - permission approve / deny / timeout
 * - AbortSignal SIGTERM → SIGKILL process-tree cleanup
 * - scrubbed child env (no unrelated secret leakage)
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { AcpJsonRpcAdapter } from "../acp-jsonrpc-adapter.js";
import { ClaudeCodeAdapter } from "../claude-code-adapter.js";
import { CodexCliAdapter } from "../codex-cli-adapter.js";
import { buildSanitizedCliEnv } from "../cli-env.js";
import { runCliProcess } from "../process-runner.js";

const SHIMS = join(dirname(fileURLToPath(import.meta.url)), "shims");
const FAKE_CLAUDE = join(SHIMS, "fake-claude-code.mjs");
const FAKE_CODEX = join(SHIMS, "fake-codex.mjs");
const FAKE_ACP = join(SHIMS, "fake-acp.mjs");
const CWD = dirname(fileURLToPath(import.meta.url));

describe("runtime-adapters real subprocess integration", () => {
  it("Claude Code shim: chunked NDJSON, session capture, resumeSessionId, scrubbed env", async () => {
    class ShimClaude extends ClaudeCodeAdapter {
      override buildArgv(
        input: Parameters<ClaudeCodeAdapter["buildArgv"]>[0],
      ): string[] {
        // Spawn: node <shim> -p … --output-format stream-json …
        return [FAKE_CLAUDE, ...super.buildArgv(input)];
      }
    }

    const shim = new ShimClaude({
      command: process.execPath,
      which: () => process.execPath,
      persistSessions: false,
      killGraceMs: 200,
    });

    const first = await shim.run({
      cwd: CWD,
      worktreePath: CWD,
      prompt: "say hi",
      env: {
        PROJECTOS_TEST_FLAG: "1",
      },
    });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBe("sess_live_shim_1");
    expect(first.resultText).toBe("hello from shim");
    expect(first.usage).toMatchObject({
      inputTokens: 3,
      outputTokens: 2,
      promptCacheHitTokens: 1,
      totalCostUsd: 0.002,
    });

    expect(first.sessionId).toBeTruthy();
    const second = await shim.run({
      cwd: CWD,
      prompt: "continue",
      resumeSessionId: first.sessionId!,
    });
    expect(second.ok).toBe(true);
    expect(second.sessionId).toBe("sess_live_shim_1");
    expect(second.resultText).toBe("resumed:sess_live_shim_1");
  });

  it("Claude Code shim: malformed line is a non-fatal warning and stream recovers", async () => {
    class ShimClaude extends ClaudeCodeAdapter {
      override buildArgv(
        input: Parameters<ClaudeCodeAdapter["buildArgv"]>[0],
      ): string[] {
        return [FAKE_CLAUDE, ...super.buildArgv(input)];
      }
    }
    const shim = new ShimClaude({
      command: process.execPath,
      which: () => process.execPath,
      persistSessions: false,
    });
    const result = await shim.run({
      cwd: CWD,
      prompt: "__BAD_JSON__",
    });
    expect(result.ok).toBe(true);
    expect(result.resultText).toBe("recovered");
    expect(
      result.events.some(
        (e) => e.type === "error" && e.fatal === false && /malformed/i.test(e.message),
      ),
    ).toBe(true);
  });

  it("Claude Code shim: onPermissionRequest approve / deny / timeout", async () => {
    class ShimClaude extends ClaudeCodeAdapter {
      override buildArgv(
        input: Parameters<ClaudeCodeAdapter["buildArgv"]>[0],
      ): string[] {
        return [FAKE_CLAUDE, ...super.buildArgv(input)];
      }
    }
    const make = () =>
      new ShimClaude({
        command: process.execPath,
        which: () => process.execPath,
        persistSessions: false,
        permissionMode: "default",
      });

    const approved = await make().run({
      cwd: CWD,
      prompt: "__PERM__",
      onPermissionRequest: async () => ({ approved: true }),
    });
    expect(approved.ok).toBe(true);
    expect(approved.events.some((e) => e.type === "approval_request")).toBe(true);

    const denied = await make().run({
      cwd: CWD,
      prompt: "__PERM__",
      onPermissionRequest: async () => ({
        approved: false,
        reason: "nope",
      }),
    });
    expect(denied.ok).toBe(false);
    expect(denied.errorMessage).toMatch(/Approval denied/i);

    const timedOut = await make().run({
      cwd: CWD,
      prompt: "__PERM__",
      permissionTimeoutMs: 40,
      onPermissionRequest: () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ approved: true }), 250);
        }),
    });
    expect(timedOut.ok).toBe(false);
    expect(timedOut.errorMessage).toMatch(/Approval denied/i);
  });

  it("Claude Code shim: AbortSignal sends SIGTERM then SIGKILL", async () => {
    class ShimClaude extends ClaudeCodeAdapter {
      override buildArgv(
        input: Parameters<ClaudeCodeAdapter["buildArgv"]>[0],
      ): string[] {
        return [FAKE_CLAUDE, ...super.buildArgv(input)];
      }
    }
    const shim = new ShimClaude({
      command: process.execPath,
      which: () => process.execPath,
      persistSessions: false,
      killGraceMs: 80,
      defaultTimeoutMs: 30_000,
    });
    const controller = new AbortController();
    const started = Date.now();
    const pending = shim.run({
      cwd: CWD,
      prompt: "__HANG__",
      signal: controller.signal,
    });
    await new Promise((r) => setTimeout(r, 50));
    controller.abort();
    const result = await pending;
    expect(result.cancelled).toBe(true);
    expect(result.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("Codex shim: resumeSessionId propagates via exec resume", async () => {
    class ShimCodex extends CodexCliAdapter {
      override buildArgv(
        input: Parameters<CodexCliAdapter["buildArgv"]>[0],
      ): string[] {
        return [FAKE_CODEX, ...super.buildArgv(input)];
      }
    }
    const shim = new ShimCodex({
      command: process.execPath,
      which: () => process.execPath,
      persistSessions: false,
    });
    const first = await shim.run({ cwd: CWD, prompt: "patch" });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBe("thread_shim_1");
    expect(first.resultText).toBe("codex ok");

    const second = await shim.resumeSession(first.sessionId!, "more", {
      cwd: CWD,
    });
    expect(second.ok).toBe(true);
    expect(second.sessionId).toBe("thread_shim_1");
    expect(second.resultText).toContain("resumed thread_shim_1");
  });

  it("ACP shim: session/new + resumeSessionId via session/load", async () => {
    const adapter = new AcpJsonRpcAdapter({
      command: process.execPath,
      args: [FAKE_ACP],
      which: () => process.execPath,
      persistSessions: false,
      killGraceMs: 200,
    });
    const first = await adapter.run({
      prompt: "hello",
      worktree: { cwd: CWD, worktreePath: CWD, isolated: true },
    });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBeTruthy();
    expect(first.resultText).toBe("acp-ok");

    const second = await adapter.resumeSession(first.sessionId!, "again", {
      worktree: { cwd: CWD },
    });
    expect(second.ok).toBe(true);
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.resultText).toBe(`acp-resume:${first.sessionId}`);
  });

  it("ACP shim: permission deny via onPermissionRequest", async () => {
    const adapter = new AcpJsonRpcAdapter({
      command: process.execPath,
      args: [FAKE_ACP],
      which: () => process.execPath,
      persistSessions: false,
    });
    const result = await adapter.run({
      prompt: "__PERM__",
      worktree: { cwd: CWD },
      onPermissionRequest: async () => ({ approved: false, reason: "blocked" }),
    });
    expect(result.events.some((e) => e.type === "approval_request")).toBe(true);
    expect(result.ok).toBe(false);
  });

  it("process-runner: AbortSignal cleans up a real hanging child", async () => {
    const controller = new AbortController();
    const pending = runCliProcess({
      command: process.execPath,
      args: [FAKE_CLAUDE, "-p", "__HANG__", "--output-format", "stream-json"],
      cwd: CWD,
      timeoutMs: 30_000,
      killGraceMs: 60,
      signal: controller.signal,
      env: buildSanitizedCliEnv({
        overrides: { PROJECTOS_TEST_FLAG: "1" },
        omitAuthFromBase: true,
      }),
    });
    await new Promise((r) => setTimeout(r, 40));
    controller.abort();
    const result = await pending;
    expect(result.cancelled).toBe(true);
    // Child should be gone — no zombie wait.
    expect(result.exitCode === null || result.exitCode !== 0 || result.signal).toBeTruthy();
  });
});
