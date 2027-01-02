/**
 * Golden / recorded CLI stream-json + NDJSON fixtures for Path B adapters.
 *
 * Covers: partial line chunking, tool-use events, rate-limit / non-zero exits,
 * timeout + cancellation cleanup, and malformed chunk resilience.
 */
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { ClaudeCodeAdapter } from "../claude-code-adapter.js";
import { CodexCliAdapter } from "../codex-cli-adapter.js";
import { NdjsonStreamParser } from "../ndjson.js";
import {
  normalizeClaudeCodeEvent,
  normalizeCodexEvent,
} from "../normalize.js";
import type { SpawnImpl } from "../process-runner.js";
import type { RuntimeStreamEvent } from "../types.js";

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);

function readFixture(...parts: string[]): string {
  return readFileSync(join(FIXTURES, ...parts), "utf8");
}

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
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
): {
  spawnImpl: SpawnImpl;
  calls: Array<{
    command: string;
    args: readonly string[];
    options: { shell?: boolean; cwd?: string };
  }>;
} {
  const calls: Array<{
    command: string;
    args: readonly string[];
    options: { shell?: boolean; cwd?: string };
  }> = [];
  const spawnImpl: SpawnImpl = (command, args, options) => {
    calls.push({
      command,
      args,
      options: options as { shell?: boolean; cwd?: string },
    });
    const child = new FakeChild();
    queueMicrotask(() => script(child, args));
    return child as unknown as ReturnType<SpawnImpl>;
  };
  return { spawnImpl, calls };
}

/** Feed NDJSON in awkward chunk boundaries (mid-line splits). */
function writeChunked(child: FakeChild, text: string, size = 17): void {
  for (let i = 0; i < text.length; i += size) {
    child.stdout.write(text.slice(i, i + size));
  }
}

describe("golden Claude Code stream-json fixtures", () => {
  it("normalizes tool-use success fixture with usage + cost", () => {
    const raw = readFixture("claude-code", "tool-use-success.ndjson");
    const events: RuntimeStreamEvent[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      events.push(...normalizeClaudeCodeEvent(JSON.parse(line)));
    }
    expect(events.some((e) => e.type === "tool_start" && e.name === "Read")).toBe(
      true,
    );
    expect(events.some((e) => e.type === "tool_start" && e.name === "Edit")).toBe(
      true,
    );
    expect(events.some((e) => e.type === "tool_result" && e.toolCallId === "toolu_01")).toBe(
      true,
    );
    const done = events.find((e) => e.type === "done");
    expect(done).toMatchObject({
      type: "done",
      result: "done",
      usage: {
        inputTokens: 120,
        outputTokens: 40,
        durationMs: 42,
        totalCostUsd: 0.0021,
      },
    });
  });

  it("maps rate-limit error result as fatal error + done", () => {
    const raw = readFixture("claude-code", "rate-limit-error.ndjson");
    const events: RuntimeStreamEvent[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      events.push(...normalizeClaudeCodeEvent(JSON.parse(line)));
    }
    expect(events.some((e) => e.type === "error" && e.fatal === true)).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "error" &&
          e.message.includes("rate_limit_exceeded"),
      ),
    ).toBe(true);
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("parses partial-line chunks and skips malformed lines", () => {
    const raw = readFixture("claude-code", "malformed-and-partial.ndjson");
    const parser = new NdjsonStreamParser();
    const issues: string[] = [];
    const parsed: unknown[] = [];
    // Split mid-file into tiny chunks to stress the parser.
    for (let i = 0; i < raw.length; i += 11) {
      parsed.push(
        ...parser.push(raw.slice(i, i + 11), (issue) => issues.push(issue.line)),
      );
    }
    parsed.push(...parser.flush((issue) => issues.push(issue.line)));
    expect(issues.length).toBeGreaterThan(0);
    const events = parsed.flatMap((row) => normalizeClaudeCodeEvent(row));
    expect(events.some((e) => e.type === "text_delta" && e.text === "recovered")).toBe(
      true,
    );
    expect(events.some((e) => e.type === "done" && e.result === "recovered")).toBe(
      true,
    );
  });

  it("adapter run: chunked tool-use fixture yields ok result + cost telemetry", async () => {
    const fixture = readFixture("claude-code", "tool-use-success.ndjson");
    const { spawnImpl } = mockSpawn((child) => {
      writeChunked(child, fixture.endsWith("\n") ? fixture : `${fixture}\n`, 23);
      child.emit("close", 0, null);
    });
    const adapter = new ClaudeCodeAdapter({
      persistSessions: false,
      which: () => "/bin/claude",
      spawnImpl,
    });
    const types: string[] = [];
    const result = await adapter.run({
      cwd: "/tmp/ws",
      prompt: "fix app",
      onEvent: (e) => types.push(e.type),
    });
    expect(result.ok).toBe(true);
    expect(result.resultText).toBe("done");
    expect(result.usage?.totalCostUsd).toBeCloseTo(0.0021);
    expect(types).toContain("tool_start");
    expect(types).toContain("tool_result");
    expect(types).toContain("done");
  });

  it("adapter run: rate-limit fixture with non-zero exit stays not-ok", async () => {
    const fixture = readFixture("claude-code", "rate-limit-error.ndjson");
    const { spawnImpl } = mockSpawn((child) => {
      writeChunked(child, fixture.endsWith("\n") ? fixture : `${fixture}\n`);
      child.emit("close", 1, null);
    });
    const adapter = new ClaudeCodeAdapter({
      persistSessions: false,
      which: () => "/bin/claude",
      spawnImpl,
    });
    const result = await adapter.run({ cwd: "/tmp/ws", prompt: "x" });
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.events.some((e) => e.type === "error")).toBe(true);
  });

  it("adapter run: cancellation cleanup kills the child", async () => {
    const controller = new AbortController();
    const { spawnImpl } = mockSpawn((child) => {
      child.stdout.write('{"type":"assistant","message":{"content":[{"type":"text","text":"');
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

describe("golden Codex NDJSON fixtures", () => {
  it("normalizes tool + file_change + usage fixture", () => {
    const raw = readFixture("codex", "tool-file-change.ndjson");
    const events: RuntimeStreamEvent[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      events.push(...normalizeCodexEvent(JSON.parse(line)));
    }
    expect(
      events.some((e) => e.type === "tool_start" && e.name === "command_execution"),
    ).toBe(true);
    expect(
      events.some(
        (e) => e.type === "file_change" && e.path === "src/a.js" && e.kind === "update",
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) => e.type === "file_change" && e.path === "src/b.js" && e.kind === "add",
      ),
    ).toBe(true);
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("maps nonzero exit / turn.failed as fatal error", () => {
    const raw = readFixture("codex", "nonzero-exit.ndjson");
    const events: RuntimeStreamEvent[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      events.push(...normalizeCodexEvent(JSON.parse(line)));
    }
    expect(
      events.some((e) => e.type === "tool_result" && e.isError === true),
    ).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "error" &&
          e.fatal === true &&
          e.message.includes("exit code 1"),
      ),
    ).toBe(true);
  });

  it("skips malformed lines and treats reconnect as non-fatal", () => {
    const raw = readFixture("codex", "malformed-reconnect.ndjson");
    const parser = new NdjsonStreamParser();
    const issues: string[] = [];
    const parsed: unknown[] = [];
    for (let i = 0; i < raw.length; i += 13) {
      parsed.push(
        ...parser.push(raw.slice(i, i + 13), (issue) => issues.push(issue.line)),
      );
    }
    parsed.push(...parser.flush((issue) => issues.push(issue.line)));
    expect(issues.length).toBeGreaterThan(0);
    const events = parsed.flatMap((row) => normalizeCodexEvent(row));
    expect(
      events.some(
        (e) => e.type === "error" && e.fatal === false && /reconnect/i.test(e.message),
      ),
    ).toBe(true);
    expect(events.some((e) => e.type === "text_delta" && e.text === "still going")).toBe(
      true,
    );
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("adapter run: chunked file-change fixture records paths + usage", async () => {
    const fixture = readFixture("codex", "tool-file-change.ndjson");
    const { spawnImpl } = mockSpawn((child) => {
      writeChunked(child, fixture.endsWith("\n") ? fixture : `${fixture}\n`, 19);
      child.emit("close", 0, null);
    });
    const adapter = new CodexCliAdapter({
      persistSessions: false,
      which: () => "/bin/codex",
      spawnImpl,
    });
    const files: string[] = [];
    const result = await adapter.run({
      cwd: "/repo",
      prompt: "patch",
      onEvent: (e) => {
        if (e.type === "file_change") files.push(e.path);
      },
    });
    expect(result.ok).toBe(true);
    expect(result.usage).toEqual({ inputTokens: 88, outputTokens: 22 });
    expect(files).toEqual(["src/a.js", "src/b.js"]);
  });

  it("adapter run: timeout cleanup invokes kill", async () => {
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
      defaultTimeoutMs: 15,
    });
    const result = await adapter.run({ cwd: "/repo", prompt: "slow" });
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    expect(kill).toHaveBeenCalled();
  });

  it("adapter run: nonzero-exit fixture is not ok", async () => {
    const fixture = readFixture("codex", "nonzero-exit.ndjson");
    const { spawnImpl } = mockSpawn((child) => {
      child.stdout.write(fixture.endsWith("\n") ? fixture : `${fixture}\n`);
      child.emit("close", 1, null);
    });
    const adapter = new CodexCliAdapter({
      persistSessions: false,
      which: () => "/bin/codex",
      spawnImpl,
    });
    const result = await adapter.run({ cwd: "/repo", prompt: "fail" });
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.events.some((e) => e.type === "error" && e.fatal)).toBe(true);
  });
});
