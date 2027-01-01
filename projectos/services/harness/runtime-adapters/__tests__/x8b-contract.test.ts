/**
 * Milestone X8-B — Offline contract suite for native CLI runtime adapters.
 *
 * Covers (zero live API calls):
 * - unified stream normalization (+ stdout/stderr/heartbeat/progress/mutation)
 * - idle-stall watchdog termination
 * - worktree boundary / path-escape rejection
 * - disconnect → bounded resume with checkpoint persistence
 * across Claude Code, Codex, and ACP adapters via mock processes / shims.
 */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AcpJsonRpcAdapter } from "../acp-jsonrpc-adapter.js";
import { ClaudeCodeAdapter } from "../claude-code-adapter.js";
import { CodexCliAdapter } from "../codex-cli-adapter.js";
import {
  isTransientDisconnectResult,
  runWithDisconnectResume,
} from "../disconnect-resume.js";
import {
  normalizeAcpEvent,
  normalizeClaudeCodeEvent,
  normalizeCodexEvent,
} from "../normalize.js";
import { createMutationSummaryTracker } from "../native-cli-helpers.js";
import { runCliProcess, type SpawnImpl } from "../process-runner.js";
import {
  loadRuntimeSessionStore,
  lookupRuntimeSession,
} from "../session-store.js";
import { createStallWatchdog } from "../stall-watchdog.js";
import {
  assertWorktreeBoundary,
  isPathInsideRoot,
  WorktreeBoundaryError,
} from "../worktree-boundary.js";
import type { RuntimeRunResult, RuntimeStreamEvent } from "../types.js";

const SHIMS = join(dirname(fileURLToPath(import.meta.url)), "shims");
const FAKE_CLAUDE = join(SHIMS, "fake-claude-code.mjs");
const FAKE_CODEX = join(SHIMS, "fake-codex.mjs");
const FAKE_ACP = join(SHIMS, "fake-acp.mjs");
const CWD = dirname(fileURLToPath(import.meta.url));

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  pid: number | undefined = undefined;
  killed = false;
  kill = vi.fn((signal?: NodeJS.Signals) => {
    this.killed = true;
    queueMicrotask(() =>
      this.emit("close", signal === "SIGKILL" ? null : 1, signal ?? null),
    );
    return true;
  });
}

function mockSpawn(
  script: (child: FakeChild, args: readonly string[]) => void,
): SpawnImpl {
  return (_command, args) => {
    const child = new FakeChild();
    queueMicrotask(() => script(child, args));
    return child as unknown as ReturnType<SpawnImpl>;
  };
}

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore.
      }
    }
  }
});

function tempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "x8b-rt-"));
  tempDirs.push(dir);
  return dir;
}

describe("X8-B stream normalization contract", () => {
  it("normalizes tool/file/usage events consistently across engines", () => {
    const claude = normalizeClaudeCodeEvent({
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "hi" },
          {
            type: "tool_use",
            id: "t1",
            name: "Edit",
            input: { file_path: "/ws/a.ts" },
          },
        ],
      },
    });
    expect(claude.map((e) => e.type)).toEqual([
      "text_delta",
      "assistant_delta",
      "tool_start",
    ]);

    const codex = normalizeCodexEvent({
      type: "item.completed",
      item: {
        type: "file_change",
        id: "fc1",
        changes: [{ path: "a.ts", kind: "update", diff: "@@" }],
      },
    });
    expect(codex.some((e) => e.type === "diff_preview")).toBe(true);
    expect(codex.some((e) => e.type === "file_diff")).toBe(true);
    expect(codex.some((e) => e.type === "file_change")).toBe(true);

    const acp = normalizeAcpEvent({
      sessionUpdate: "progress",
      message: "halfway",
      percent: 50,
    });
    expect(acp).toEqual([
      { type: "progress", message: "halfway", percent: 50, code: "progress" },
    ]);
  });

  it("aggregates file mutations into a summary event", () => {
    const out: RuntimeStreamEvent[] = [];
    const tracker = createMutationSummaryTracker((e) => out.push(e));
    tracker.observe({ type: "diff_preview", path: "a.ts", kind: "add" });
    tracker.observe({ type: "file_change", path: "b.ts", kind: "update" });
    tracker.observe({ type: "file_edit", path: "c.ts", kind: "delete" });
    tracker.flush();
    expect(out).toEqual([
      {
        type: "file_mutation_summary",
        added: 1,
        updated: 1,
        deleted: 1,
        paths: ["a.ts", "b.ts", "c.ts"],
      },
    ]);
  });
});

describe("X8-B idle-stall watchdog", () => {
  it("fires after configurable idle silence", () => {
    let now = 0;
    const stalls: number[] = [];
    const heartbeats: number[] = [];
    const timers: Array<{ every: number; fn: () => void }> = [];
    const watchdog = createStallWatchdog({
      idleStallTimeoutMs: 100,
      heartbeatIntervalMs: 40,
      now: () => now,
      setIntervalFn: ((fn: () => void, every: number) => {
        timers.push({ every, fn: fn as () => void });
        return 1 as unknown as NodeJS.Timeout;
      }) as typeof setInterval,
      clearIntervalFn: (() => undefined) as typeof clearInterval,
      onStall: ({ idleMs }) => stalls.push(idleMs),
      onHeartbeat: () => heartbeats.push(now),
    });
    watchdog.touch();
    now = 40;
    for (const timer of timers) timer.fn();
    expect(stalls).toEqual([]);
    expect(heartbeats.length).toBeGreaterThan(0);
    now = 140;
    for (const timer of timers) timer.fn();
    expect(stalls[0]).toBeGreaterThanOrEqual(100);
    watchdog.stop();
  });

  it("runCliProcess kills a silent child on idle stall", async () => {
    const spawnImpl = mockSpawn((child) => {
      // Never write; wait for stall kill.
      void child;
    });
    const heartbeats: RuntimeStreamEvent[] = [];
    const result = await runCliProcess({
      command: "fake",
      args: [],
      cwd: CWD,
      timeoutMs: 5_000,
      idleStallTimeoutMs: 80,
      heartbeatIntervalMs: 30,
      killGraceMs: 20,
      spawnImpl,
      onHeartbeat: (event) => heartbeats.push(event),
    });
    expect(result.stalled).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(result.stallIdleMs).toBeGreaterThanOrEqual(80);
    expect(heartbeats.some((e) => e.type === "heartbeat")).toBe(true);
  });

  it("Claude Code adapter surfaces idle_stall diagnostic", async () => {
    const spawnImpl = mockSpawn(() => {
      // Silent child.
    });
    const adapter = new ClaudeCodeAdapter({
      which: () => "/bin/claude",
      spawnImpl,
      persistSessions: false,
      defaultIdleStallTimeoutMs: 70,
      defaultMaxDisconnectRetries: 0,
      killGraceMs: 20,
    });
    const events: RuntimeStreamEvent[] = [];
    const result = await adapter.run({
      cwd: CWD,
      prompt: "hang please",
      timeoutMs: 5_000,
      idleStallTimeoutMs: 70,
      heartbeatIntervalMs: 25,
      maxDisconnectRetries: 0,
      onEvent: (e) => events.push(e),
    });
    expect(result.stalled).toBe(true);
    expect(result.ok).toBe(false);
    expect(
      events.some(
        (e) => e.type === "diagnostic" && e.code === "idle_stall",
      ),
    ).toBe(true);
    expect(events.some((e) => e.type === "heartbeat")).toBe(true);
  });
});

describe("X8-B worktree boundary isolation", () => {
  it("accepts cwd inside workspace / worktree", () => {
    const binding = assertWorktreeBoundary({
      cwd: "/repo/.projectos/runtime-adapters/worktrees/t1",
      workspaceRoot: "/repo",
      worktree: {
        cwd: "/repo/.projectos/runtime-adapters/worktrees/t1",
        worktreePath: "/repo/.projectos/runtime-adapters/worktrees/t1",
        isolated: true,
      },
    });
    expect(binding.cwd).toContain("/worktrees/t1");
    expect(isPathInsideRoot("/repo", binding.cwd)).toBe(true);
  });

  it("rejects path escapes outside the boundary root", () => {
    expect(() =>
      assertWorktreeBoundary({
        cwd: "/tmp/evil",
        workspaceRoot: "/repo",
      }),
    ).toThrow(WorktreeBoundaryError);

    expect(() =>
      assertWorktreeBoundary({
        cwd: "relative/path",
      }),
    ).toThrow(/absolute/i);
  });

  it("Claude / Codex / ACP adapters refuse escaping cwd without spawning", async () => {
    const claude = new ClaudeCodeAdapter({
      which: () => "/bin/claude",
      persistSessions: false,
      spawnImpl: mockSpawn(() => {
        throw new Error("should not spawn");
      }),
    });
    const claudeResult = await claude.run({
      cwd: "/tmp/outside",
      workspaceRoot: "/repo/workspace",
      prompt: "nope",
    });
    expect(claudeResult.ok).toBe(false);
    expect(claudeResult.errorMessage).toMatch(/escapes boundary/i);

    const codex = new CodexCliAdapter({
      which: () => "/bin/codex",
      persistSessions: false,
      spawnImpl: mockSpawn(() => {
        throw new Error("should not spawn");
      }),
    });
    const codexResult = await codex.run({
      cwd: "/tmp/outside",
      workspaceRoot: "/repo/workspace",
      prompt: "nope",
    });
    expect(codexResult.ok).toBe(false);
    expect(codexResult.errorMessage).toMatch(/escapes boundary/i);

    const acp = new AcpJsonRpcAdapter({
      which: () => "/bin/acp",
      persistSessions: false,
      spawnImpl: mockSpawn(() => {
        throw new Error("should not spawn");
      }),
    });
    const acpResult = await acp.run({
      prompt: "nope",
      worktree: { cwd: "/tmp/outside" },
      workspaceRoot: "/repo/workspace",
    });
    expect(acpResult.ok).toBe(false);
    expect(acpResult.errorMessage).toMatch(/escapes boundary/i);
  });

  it("denies permission requests whose tool input escapes the worktree", async () => {
    const spawnImpl = mockSpawn((child) => {
      child.stdout.write(
        `${JSON.stringify({
          type: "control_request",
          request_id: "p1",
          tool_name: "Write",
          input: { path: "/etc/passwd" },
        })}\n`,
      );
      child.stdout.write(
        `${JSON.stringify({
          type: "result",
          subtype: "success",
          result: "should-deny",
          session_id: "sess_escape",
        })}\n`,
      );
      child.emit("close", 0, null);
    });
    const adapter = new ClaudeCodeAdapter({
      which: () => "/bin/claude",
      spawnImpl,
      persistSessions: false,
      permissionMode: "default",
      defaultIdleStallTimeoutMs: 0,
      defaultMaxDisconnectRetries: 0,
    });
    const result = await adapter.run({
      cwd: CWD,
      workspaceRoot: CWD,
      prompt: "write",
      idleStallTimeoutMs: 0,
      maxDisconnectRetries: 0,
      onPermissionRequest: async () => ({ approved: true }),
    });
    expect(result.ok).toBe(false);
    expect(result.errorMessage).toMatch(/escapes worktree|path_escape|passwd/i);
  });
});

describe("X8-B disconnect resume + checkpoint", () => {
  it("classifies broken-pipe failures as transient", () => {
    expect(
      isTransientDisconnectResult({
        ok: false,
        exitCode: 1,
        errorMessage: "Error: write EPIPE broken pipe",
      }),
    ).toBe(true);
    expect(
      isTransientDisconnectResult({
        ok: false,
        exitCode: 1,
        errorMessage: "tool denied by policy",
      }),
    ).toBe(false);
  });

  it("retries with preserved session cursor and persists checkpoint", async () => {
    const workspace = tempWorkspace();
    let attempts = 0;
    const result = await runWithDisconnectResume({
      input: { prompt: "go", sessionId: undefined as string | undefined },
      maxDisconnectRetries: 2,
      persist: {
        workspaceRoot: workspace,
        adapter: "claude-code",
        enabled: true,
      },
      getSessionId: (run) => run.sessionId,
      withResumeSession: (input, sessionId) => ({ ...input, sessionId }),
      runOnce: async (input) => {
        attempts += 1;
        if (attempts === 1) {
          return {
            ok: false,
            cancelled: false,
            timedOut: false,
            exitCode: 1,
            sessionId: "sess_recover",
            errorMessage: "broken pipe",
            events: [
              { type: "session_id", sessionId: "sess_recover" },
              { type: "tool_start", toolCallId: "t1", name: "Edit" },
              { type: "error", message: "broken pipe", fatal: true },
            ],
          } satisfies RuntimeRunResult;
        }
        expect(input.sessionId).toBe("sess_recover");
        return {
          ok: true,
          cancelled: false,
          timedOut: false,
          exitCode: 0,
          sessionId: "sess_recover",
          events: [
            { type: "session_id", sessionId: "sess_recover" },
            { type: "done", result: "recovered", sessionId: "sess_recover" },
          ],
          resultText: "recovered",
        } satisfies RuntimeRunResult;
      },
    });
    expect(result.ok).toBe(true);
    expect(result.disconnectRetries).toBe(1);
    expect(attempts).toBe(2);
    const stored = lookupRuntimeSession(workspace, "claude-code");
    expect(stored?.externalSessionId).toBe("sess_recover");
    expect(stored?.checkpoint?.sessionId).toBe("sess_recover");
    expect(stored?.checkpoint?.eventCount).toBeGreaterThan(0);
    const file = loadRuntimeSessionStore(workspace);
    expect(file.sessions).toHaveLength(1);
  });

  it("Claude Code shim: broken-pipe then resume succeeds offline", async () => {
    class ShimClaude extends ClaudeCodeAdapter {
      override buildArgv(
        input: Parameters<ClaudeCodeAdapter["buildArgv"]>[0],
      ): string[] {
        return [FAKE_CLAUDE, ...super.buildArgv(input)];
      }
    }
    const workspace = tempWorkspace();
    const shim = new ShimClaude({
      command: process.execPath,
      which: () => process.execPath,
      persistSessions: true,
      defaultIdleStallTimeoutMs: 0,
      defaultMaxDisconnectRetries: 2,
      killGraceMs: 100,
    });

    // First establish a durable session via a healthy run.
    const first = await shim.run({
      cwd: workspace,
      workspaceRoot: workspace,
      prompt: "say hi",
      idleStallTimeoutMs: 0,
    });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBeTruthy();

    // Force a disconnect-style failure with a mock spawn, then fall back.
    let calls = 0;
    const flaky = new ClaudeCodeAdapter({
      which: () => "/bin/claude",
      persistSessions: true,
      defaultIdleStallTimeoutMs: 0,
      defaultMaxDisconnectRetries: 1,
      spawnImpl: mockSpawn((child, args) => {
        calls += 1;
        const resumeIdx = args.indexOf("--resume");
        const resumed = resumeIdx >= 0 ? args[resumeIdx + 1] : undefined;
        if (calls === 1) {
          child.stdout.write(
            `${JSON.stringify({
              type: "system",
              subtype: "init",
              session_id: first.sessionId,
            })}\n`,
          );
          child.stderr.write("Error: broken pipe\n");
          child.emit("close", 1, null);
          return;
        }
        expect(resumed).toBe(first.sessionId);
        child.stdout.write(
          `${JSON.stringify({
            type: "result",
            subtype: "success",
            result: "resumed-ok",
            session_id: first.sessionId,
            usage: { input_tokens: 1, output_tokens: 1 },
          })}\n`,
        );
        child.emit("close", 0, null);
      }),
    });

    const recovered = await flaky.run({
      cwd: workspace,
      workspaceRoot: workspace,
      prompt: "continue after disconnect",
      idleStallTimeoutMs: 0,
      maxDisconnectRetries: 1,
    });
    expect(recovered.ok).toBe(true);
    expect(recovered.disconnectRetries).toBe(1);
    expect(recovered.resultText).toBe("resumed-ok");
    expect(recovered.sessionId).toBe(first.sessionId);
  });
});

describe("X8-B offline shim parity (Claude / Codex / ACP)", () => {
  it("emits opt-in stdout chunks and file mutation summary on Codex shim", async () => {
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
      defaultIdleStallTimeoutMs: 0,
      defaultMaxDisconnectRetries: 0,
    });
    const events: RuntimeStreamEvent[] = [];
    const result = await shim.run({
      cwd: CWD,
      prompt: "edit file",
      idleStallTimeoutMs: 0,
      emitIoChunks: true,
      maxDisconnectRetries: 0,
      onEvent: (e) => events.push(e),
    });
    expect(result.ok).toBe(true);
    expect(events.some((e) => e.type === "stdout_chunk")).toBe(true);
    // fake-codex emits a file_change item for the default prompt path.
    expect(
      events.some(
        (e) =>
          e.type === "file_mutation_summary" ||
          e.type === "diff_preview" ||
          e.type === "file_change",
      ),
    ).toBe(true);
  });

  it("ACP shim: progress + resume session load stay within worktree cwd", async () => {
    const shim = new AcpJsonRpcAdapter({
      command: process.execPath,
      args: [FAKE_ACP],
      which: () => process.execPath,
      persistSessions: false,
      defaultIdleStallTimeoutMs: 0,
      defaultMaxDisconnectRetries: 0,
      killGraceMs: 200,
    });
    const first = await shim.run({
      prompt: "hello",
      worktree: { cwd: CWD, worktreePath: CWD, isolated: true },
      workspaceRoot: CWD,
      idleStallTimeoutMs: 0,
      maxDisconnectRetries: 0,
    });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBeTruthy();

    const second = await shim.resumeSession(first.sessionId!, "again", {
      worktree: { cwd: CWD, worktreePath: CWD, isolated: true },
      workspaceRoot: CWD,
      idleStallTimeoutMs: 0,
      maxDisconnectRetries: 0,
    });
    expect(second.ok).toBe(true);
    expect(second.sessionId).toBe(first.sessionId);
  });
});
