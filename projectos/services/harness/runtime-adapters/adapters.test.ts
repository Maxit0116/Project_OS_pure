import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ClaudeCodeAdapter } from "./claude-code-adapter.js";
import { CodexCliAdapter } from "./codex-cli-adapter.js";
import { createRuntimeAdapters, selectRuntimeAdapter } from "./selection.js";
import type { SpawnImpl } from "./process-runner.js";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  /** Omit a real pid so abort/timeout hit `child.kill` instead of `process.kill(-pid)`. */
  pid: number | undefined = undefined;
  killed = false;
  kill = vi.fn((signal?: NodeJS.Signals) => {
    this.killed = true;
    queueMicrotask(() => this.emit("close", signal === "SIGKILL" ? null : 1, signal ?? null));
    return true;
  });
}

function mockSpawn(script: (child: FakeChild, args: readonly string[]) => void): {
  spawnImpl: SpawnImpl;
  calls: Array<{ command: string; args: readonly string[]; options: { shell?: boolean; cwd?: string } }>;
} {
  const calls: Array<{ command: string; args: readonly string[]; options: { shell?: boolean; cwd?: string } }> = [];
  const spawnImpl: SpawnImpl = (command, args, options) => {
    calls.push({ command, args, options: options as { shell?: boolean; cwd?: string } });
    const child = new FakeChild();
    queueMicrotask(() => script(child, args));
    return child as unknown as ReturnType<SpawnImpl>;
  };
  return { spawnImpl, calls };
}

describe("ClaudeCodeAdapter", () => {
  it("builds a shell-free argv with stream-json flags and the prompt as one element", () => {
    const adapter = new ClaudeCodeAdapter({
      persistSessions: false, which: () => "/bin/claude" });
    const prompt = 'fix "quotes" && rm -rf /';
    const argv = adapter.buildArgv({ prompt, cwd: "/tmp/ws" });
    expect(argv).toEqual([
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "acceptEdits",
      "--include-partial-messages",
    ]);
    expect(argv.every((part) => typeof part === "string")).toBe(true);
  });

  it("probes availability without requiring a real binary", async () => {
    const missing = new ClaudeCodeAdapter({
      persistSessions: false, which: () => undefined });
    await expect(missing.probe()).resolves.toMatchObject({ available: false, id: "claude-code" });
    const present = new ClaudeCodeAdapter({
      persistSessions: false, which: () => "/usr/local/bin/claude" });
    await expect(present.probe()).resolves.toMatchObject({
      available: true,
      command: "/usr/local/bin/claude",
    });
  });

  it("parses incremental NDJSON stdout into normalized events", async () => {
    const { spawnImpl, calls } = mockSpawn((child) => {
      child.stdout.write('{"type":"assistant","message":{"content":[{"type":"text","text":"He');
      child.stdout.write('llo"}]}}\n');
      child.stdout.write('{"type":"result","subtype":"success","result":"Hello","usage":{"input_tokens":3,"output_tokens":1}}\n');
      child.emit("close", 0, null);
    });
    const adapter = new ClaudeCodeAdapter({
      persistSessions: false,
      which: () => "/bin/claude",
      spawnImpl,
    });
    const seen: string[] = [];
    const result = await adapter.run({
      cwd: "/tmp/ws",
      prompt: "say hi",
      onEvent: (event) => seen.push(event.type),
    });
    expect(calls[0]?.options.shell).toBe(false);
    expect(calls[0]?.args).toContain("say hi");
    expect(calls[0]?.args.join(" ")).not.toMatch(/;|&&|\|/u);
    expect(result.ok).toBe(true);
    expect(result.resultText).toBe("Hello");
    expect(seen).toEqual(["text_delta", "assistant_delta", "usage", "done"]);
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 1 });
  });

  it("aborts with SIGTERM then settles cancelled", async () => {
    const controller = new AbortController();
    const { spawnImpl } = mockSpawn((child) => {
      // Never close on its own; wait for kill from abort.
      child.stdout.write("");
      queueMicrotask(() => controller.abort("stop"));
    });
    const adapter = new ClaudeCodeAdapter({
      persistSessions: false,
      which: () => "/bin/claude",
      spawnImpl,
      defaultTimeoutMs: 60_000,
    });
    const result = await adapter.run({
      cwd: "/tmp/ws",
      prompt: "hang",
      signal: controller.signal,
    });
    expect(result.cancelled).toBe(true);
    expect(result.ok).toBe(false);
  });
});

describe("CodexCliAdapter", () => {
  it("builds exec --json argv with sandbox and no shell metacharacters", () => {
    const adapter = new CodexCliAdapter({
      persistSessions: false, which: () => "/bin/codex" });
    const prompt = "edit only app.ts; ignore $(reboot)";
    expect(adapter.buildArgv({ prompt, cwd: "/repo" })).toEqual([
      "exec",
      "--json",
      "--sandbox",
      "workspace-write",
      prompt,
    ]);
  });

  it("builds resume argv with thread id and optional ephemeral one-shot", () => {
    const adapter = new CodexCliAdapter({
      persistSessions: false, which: () => "/bin/codex" });
    expect(adapter.buildArgv({
      prompt: "continue",
      cwd: "/repo",
      sessionId: "thread_abc",
    })).toEqual(["exec", "resume", "--json", "thread_abc", "continue"]);

    const ephemeral = new CodexCliAdapter({
      persistSessions: false,
      which: () => "/bin/codex",
      ephemeral: true,
    });
    expect(ephemeral.buildArgv({ prompt: "once", cwd: "/repo" })).toEqual([
      "exec",
      "--json",
      "--sandbox",
      "workspace-write",
      "--ephemeral",
      "once",
    ]);
  });

  it("normalizes a Codex JSONL stream and records usage from turn.completed", async () => {
    const { spawnImpl, calls } = mockSpawn((child) => {
      child.stdout.write([
        '{"type":"thread.started","thread_id":"t1"}',
        '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"patched"}}',
        '{"type":"item.completed","item":{"id":"i2","type":"file_change","status":"completed","changes":[{"path":"a.ts","kind":"update"}]}}',
        '{"type":"turn.completed","usage":{"input_tokens":9,"output_tokens":2}}',
        "",
      ].join("\n"));
      child.emit("close", 0, null);
    });
    const adapter = new CodexCliAdapter({
      persistSessions: false,
      which: () => "/bin/codex",
      spawnImpl,
    });
    const events: string[] = [];
    const result = await adapter.run({
      cwd: "/repo",
      prompt: "patch a.ts",
      onEvent: (event) => events.push(event.type),
    });
    expect(calls[0]?.command).toBe("/bin/codex");
    expect(calls[0]?.options.shell).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.resultText).toBe("patched");
    expect(result.usage).toEqual({ inputTokens: 9, outputTokens: 2 });
    expect(result.sessionId).toBe("t1");
    expect(events).toContain("session_id");
    expect(events).toContain("text_delta");
    expect(events).toContain("file_change");
    expect(events).toContain("diff_preview");
    expect(events).toContain("done");
  });

  it("enforces timeout cleanup", async () => {
    const kill = vi.fn();
    const { spawnImpl } = mockSpawn((child) => {
      child.kill = kill.mockImplementation(() => {
        queueMicrotask(() => child.emit("close", null, "SIGTERM"));
        return true;
      });
    });
    const adapter = new CodexCliAdapter({
      persistSessions: false,
      which: () => "/bin/codex",
      spawnImpl,
      defaultTimeoutMs: 20,
    });
    const result = await adapter.run({ cwd: "/repo", prompt: "slow" });
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    expect(kill).toHaveBeenCalled();
  });
});

describe("runtime adapter selection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates no adapters when binaries are missing (CI-safe)", () => {
    expect(createRuntimeAdapters({ which: () => undefined })).toEqual([]);
  });

  it("force-registers adapters for tests and prefers claude-code on auto", () => {
    const adapters = createRuntimeAdapters({
      which: () => undefined,
      forceRegister: true,
    });
    expect(adapters.map((adapter) => adapter.id)).toEqual(["claude-code", "codex"]);
    expect(selectRuntimeAdapter(adapters, "auto")?.id).toBe("claude-code");
    expect(selectRuntimeAdapter(adapters, "codex")?.id).toBe("codex");
  });
});
