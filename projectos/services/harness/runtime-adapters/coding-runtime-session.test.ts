import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { AcpJsonRpcAdapter } from "./acp-jsonrpc-adapter.js";
import { AgentToolLoopAdapter } from "./agent-tool-loop-adapter.js";
import { ClaudeCodeAdapter } from "./claude-code-adapter.js";
import {
  CodingEngineSelector,
  probeAvailableRuntimes,
  selectCodingEngine,
} from "./coding-engine-selector.js";
import { CodexCliAdapter } from "./codex-cli-adapter.js";
import type { SpawnImpl } from "./process-runner.js";
import type { ApprovalDecision, RuntimeStreamEvent } from "./types.js";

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
): {
  spawnImpl: SpawnImpl;
  calls: Array<{
    command: string;
    args: readonly string[];
    options: { shell?: boolean; cwd?: string; stdio?: unknown; detached?: boolean };
  }>;
} {
  const calls: Array<{
    command: string;
    args: readonly string[];
    options: { shell?: boolean; cwd?: string; stdio?: unknown; detached?: boolean };
  }> = [];
  const spawnImpl: SpawnImpl = (command, args, options) => {
    calls.push({
      command,
      args,
      options: options as {
        shell?: boolean;
        cwd?: string;
        stdio?: unknown;
        detached?: boolean;
      },
    });
    const child = new FakeChild();
    queueMicrotask(() => script(child, args));
    return child as unknown as ReturnType<SpawnImpl>;
  };
  return { spawnImpl, calls };
}

describe("ClaudeCodeAdapter session resume + approval", () => {
  it("extracts session_id from system.init and resumes with --resume", async () => {
    let call = 0;
    const { spawnImpl, calls } = mockSpawn((child) => {
      call += 1;
      if (call === 1) {
        child.stdout.write(
          [
            '{"type":"system","subtype":"init","session_id":"sess_live_1"}',
            '{"type":"assistant","message":{"content":[{"type":"text","text":"first"}]}}',
            '{"type":"result","subtype":"success","result":"first","session_id":"sess_live_1","usage":{"input_tokens":2,"output_tokens":1}}',
            "",
          ].join("\n"),
        );
        child.emit("close", 0, null);
        return;
      }
      child.stdout.write(
        [
          // Per-invocation tag must NOT replace canonical resume id.
          '{"type":"system","subtype":"init","session_id":"sess_tag_should_ignore"}',
          '{"type":"assistant","message":{"content":[{"type":"text","text":"second"}]}}',
          '{"type":"result","subtype":"success","result":"second"}',
          "",
        ].join("\n"),
      );
      child.emit("close", 0, null);
    });

    const adapter = new ClaudeCodeAdapter({
      persistSessions: false,
      which: () => "/bin/claude",
      spawnImpl,
    });
    const first = await adapter.run({
      cwd: "/tmp/ws",
      prompt: "start",
    });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBe("sess_live_1");
    expect(first.events.some((e) => e.type === "session_id")).toBe(true);

    const second = await adapter.resumeSession("sess_live_1", "follow up", {
      cwd: "/tmp/ws",
    });
    expect(second.ok).toBe(true);
    expect(second.sessionId).toBe("sess_live_1");
    expect(calls[1]?.args).toContain("--resume");
    expect(calls[1]?.args).toContain("sess_live_1");
    expect(calls[1]?.args).not.toContain("sess_tag_should_ignore");
  });

  it("invokes onApprovalRequest and records allow-session", async () => {
    const decisions: string[] = [];
    const { spawnImpl } = mockSpawn((child) => {
      child.stdout.write(
        [
          '{"type":"system","subtype":"init","session_id":"s1"}',
          '{"type":"control_request","request_id":"r1","tool_name":"Bash","input":{"command":"ls"}}',
          '{"type":"result","subtype":"success","result":"ok"}',
          "",
        ].join("\n"),
      );
      child.emit("close", 0, null);
    });
    const adapter = new ClaudeCodeAdapter({
      persistSessions: false,
      which: () => "/bin/claude",
      spawnImpl,
    });
    const result = await adapter.run({
      cwd: "/tmp/ws",
      prompt: "list",
      onApprovalRequest: async (request): Promise<ApprovalDecision> => {
        decisions.push(request.toolName);
        return "allow-session";
      },
    });
    expect(decisions).toEqual(["Bash"]);
    expect(result.events.some((e) => e.type === "approval_request")).toBe(true);
    expect(result.ok).toBe(true);
  });

  it("denies approval and marks run not-ok", async () => {
    const { spawnImpl } = mockSpawn((child) => {
      child.stdout.write(
        '{"type":"control_request","request_id":"r2","tool_name":"Bash"}\n{"type":"result","subtype":"success","result":"x"}\n',
      );
      child.emit("close", 0, null);
    });
    const adapter = new ClaudeCodeAdapter({
      persistSessions: false,
      which: () => "/bin/claude",
      spawnImpl,
    });
    const result = await adapter.run({
      cwd: "/tmp/ws",
      prompt: "nope",
      onApprovalRequest: async (): Promise<ApprovalDecision> => "deny",
    });
    expect(result.ok).toBe(false);
    expect(result.errorMessage).toMatch(/Approval denied/i);
  });

  it("aborts with process cleanup and cancelled=true", async () => {
    const controller = new AbortController();
    const { spawnImpl } = mockSpawn((child) => {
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

describe("CodexCliAdapter session resume", () => {
  it("captures thread_id and resumes via exec resume", async () => {
    let call = 0;
    const { spawnImpl, calls } = mockSpawn((child) => {
      call += 1;
      if (call === 1) {
        child.stdout.write(
          [
            '{"type":"thread.started","thread_id":"thread_42"}',
            '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"hello"}}',
            '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}',
            "",
          ].join("\n"),
        );
        child.emit("close", 0, null);
        return;
      }
      child.stdout.write(
        [
          '{"type":"thread.started","thread_id":"thread_42"}',
          '{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"again"}}',
          '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}',
          "",
        ].join("\n"),
      );
      child.emit("close", 0, null);
    });

    const adapter = new CodexCliAdapter({
      persistSessions: false,
      which: () => "/bin/codex",
      spawnImpl,
    });
    const first = await adapter.run({ cwd: "/repo", prompt: "hi" });
    expect(first.sessionId).toBe("thread_42");
    expect(first.resultText).toBe("hello");

    const second = await adapter.resumeSession("thread_42", "more", {
      cwd: "/repo",
    });
    expect(second.ok).toBe(true);
    expect(calls[1]?.args).toEqual([
      "exec",
      "resume",
      "--json",
      "thread_42",
      "more",
    ]);
  });
});

describe("AcpJsonRpcAdapter stdio round-trip", () => {
  it("completes initialize → session/new → session/prompt over NDJSON-RPC", async () => {
    const { spawnImpl, calls } = mockSpawn((child) => {
      const pending: string[] = [];
      child.stdin.on("data", (chunk: Buffer) => {
        pending.push(chunk.toString("utf8"));
        const joined = pending.join("");
        const lines = joined.split("\n").filter((line) => line.trim());
        for (const line of lines) {
          let msg: {
            id?: number;
            method?: string;
            params?: { sessionId?: string };
          };
          try {
            msg = JSON.parse(line) as typeof msg;
          } catch {
            continue;
          }
          if (msg.method === "initialize" && msg.id !== undefined) {
            child.stdout.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: {
                  protocolVersion: 1,
                  agentInfo: { name: "mock-acp", version: "0.0.1" },
                  capabilities: {},
                },
              })}\n`,
            );
          } else if (msg.method === "session/new" && msg.id !== undefined) {
            child.stdout.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: { sessionId: "acp_sess_1" },
              })}\n`,
            );
            child.stdout.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                method: "session/update",
                params: {
                  sessionId: "acp_sess_1",
                  update: {
                    sessionUpdate: "agent_message_chunk",
                    content: { type: "text", text: "hello-acp" },
                  },
                },
              })}\n`,
            );
          } else if (msg.method === "session/prompt" && msg.id !== undefined) {
            child.stdout.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: { stopReason: "end_turn" },
              })}\n`,
            );
            queueMicrotask(() => child.emit("close", 0, null));
          }
        }
        pending.length = 0;
      });
    });

    const adapter = new AcpJsonRpcAdapter({
      persistSessions: false,
      which: () => "/usr/bin/acp-agent",
      spawnImpl,
      defaultTimeoutMs: 5_000,
    });
    const events: RuntimeStreamEvent[] = [];
    const result = await adapter.run({
      prompt: "say hi",
      worktree: { cwd: "/tmp/project", isolated: true, branch: "agent/wt-1" },
      onEvent: (event) => events.push(event),
    });

    expect(calls[0]?.options.shell).toBe(false);
    expect(calls[0]?.options.stdio).toEqual(["pipe", "pipe", "pipe"]);
    expect(result.ok).toBe(true);
    expect(result.sessionId).toBe("acp_sess_1");
    expect(result.resultText).toContain("hello-acp");
    expect(events.some((e) => e.type === "session_id")).toBe(true);
    expect(events.some((e) => e.type === "text_delta")).toBe(true);
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("routes session/request_permission through onApprovalRequest", async () => {
    const { spawnImpl } = mockSpawn((child) => {
      child.stdin.on("data", (chunk: Buffer) => {
        const line = chunk.toString("utf8").trim().split("\n").pop() ?? "";
        let msg: { id?: number; method?: string };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          return;
        }
        if (msg.method === "initialize" && msg.id !== undefined) {
          child.stdout.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } })}\n`,
          );
        } else if (msg.method === "session/new" && msg.id !== undefined) {
          child.stdout.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s" } })}\n`,
          );
          child.stdout.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: 99,
              method: "session/request_permission",
              params: {
                toolCall: { title: "Write", rawInput: { path: "a.ts" } },
              },
            })}\n`,
          );
        } else if (msg.method === "session/prompt" && msg.id !== undefined) {
          child.stdout.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } })}\n`,
          );
          queueMicrotask(() => child.emit("close", 0, null));
        }
      });
    });

    const seen: string[] = [];
    const adapter = new AcpJsonRpcAdapter({
      persistSessions: false,
      which: () => "/usr/bin/acp-agent",
      spawnImpl,
    });
    const result = await adapter.run({
      prompt: "edit",
      worktree: { cwd: "/tmp/ws" },
      onApprovalRequest: async (request): Promise<ApprovalDecision> => {
        seen.push(request.toolName);
        return "allow";
      },
    });
    expect(seen).toContain("Write");
    expect(result.events.some((e) => e.type === "approval_request")).toBe(true);
  });
});

describe("CodingEngineSelector", () => {
  it("probeAvailableRuntimes reports native miss + builtin always on", () => {
    const probes = probeAvailableRuntimes(() => undefined);
    expect(probes["claude-code"].available).toBe(false);
    expect(probes.codex.available).toBe(false);
    expect(probes.acp.available).toBe(false);
    expect(probes["builtin-tool-loop"].available).toBe(true);
  });

  it("auto prefers healthy native CLI when present", () => {
    const selector = new CodingEngineSelector({
      which: (command) => (command === "codex" ? "/bin/codex" : undefined),
      preference: "auto",
      includeBuiltinFallback: true,
    });
    const selected = selector.select();
    expect(selected?.engineId).toBe("codex");
  });

  it("auto falls back to builtin-tool-loop when no CLI is installed", () => {
    const selector = new CodingEngineSelector({
      which: () => undefined,
      preference: "auto",
    });
    const selected = selector.select();
    expect(selected?.engineId).toBe("builtin-tool-loop");
  });

  it("honors explicit engine preference", () => {
    const selector = new CodingEngineSelector({
      which: () => undefined,
      forceRegister: ["claude-code", "builtin-tool-loop"],
      preference: "claude-code",
    });
    expect(selector.select("claude-code")?.engineId).toBe("claude-code");
    expect(selector.select("acp")).toBeUndefined();
  });

  it("selectCodingEngine picks first in default order", () => {
    const sessions = [
      new AgentToolLoopAdapter(),
      new ClaudeCodeAdapter({
      persistSessions: false, which: () => "/bin/claude" }).asCodingSession(),
    ];
    expect(selectCodingEngine(sessions, "auto")?.engineId).toBe("claude-code");
  });
});

describe("AgentToolLoopAdapter", () => {
  it("implements CodingRuntimeSession with resume continuity", async () => {
    const prompts: string[] = [];
    const adapter = new AgentToolLoopAdapter({
      runner: async (input) => {
        prompts.push(input.prompt);
        return {
          ok: true as const,
          resultText: `echo:${input.prompt}`,
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        };
      },
    });
    const first = await adapter.run({
      prompt: "one",
      worktree: { cwd: "/tmp/ws" },
    });
    expect(first.ok).toBe(true);
    expect(first.sessionId).toBeTruthy();
    const second = await adapter.resumeSession(first.sessionId!, "two", {
      worktree: { cwd: "/tmp/ws" },
    });
    expect(second.ok).toBe(true);
    expect(second.sessionId).toBe(first.sessionId);
    expect(prompts).toEqual(["one", "two"]);
  });

  it("surfaces AbortSignal as cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const adapter = new AgentToolLoopAdapter();
    const result = await adapter.run({
      prompt: "x",
      worktree: { cwd: "/tmp/ws" },
      signal: controller.signal,
    });
    expect(result.cancelled).toBe(true);
    expect(result.ok).toBe(false);
  });
});
