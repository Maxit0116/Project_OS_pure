import { describe, expect, it } from "vitest";

import {
  normalizeAcpEvent,
  normalizeClaudeCodeEvent,
  normalizeCodexEvent,
} from "./normalize.js";

describe("normalizeClaudeCodeEvent", () => {
  it("maps assistant text, thinking, and tool_use blocks", () => {
    const events = normalizeClaudeCodeEvent({
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "plan" },
          { type: "text", text: "hello" },
          { type: "tool_use", id: "t1", name: "Read", input: { path: "a.ts" } },
        ],
      },
    });
    expect(events).toEqual([
      { type: "reasoning_delta", text: "plan" },
      { type: "text_delta", text: "hello" },
      { type: "assistant_delta", text: "hello" },
      { type: "tool_start", toolCallId: "t1", name: "Read", input: { path: "a.ts" } },
    ]);
  });

  it("maps user tool_result and stream_event deltas", () => {
    expect(normalizeClaudeCodeEvent({
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: "t1", content: "ok", is_error: false }],
      },
    })).toEqual([
      { type: "tool_result", toolCallId: "t1", output: "ok" },
      { type: "tool_end", toolCallId: "t1", output: "ok" },
    ]);

    expect(normalizeClaudeCodeEvent({
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "x" } },
    })).toEqual([
      { type: "text_delta", text: "x" },
      { type: "assistant_delta", text: "x" },
    ]);
  });

  it("maps success and error result lines including promptCacheHitTokens", () => {
    expect(normalizeClaudeCodeEvent({
      type: "result",
      subtype: "success",
      result: "done",
      duration_ms: 12,
      usage: {
        input_tokens: 1,
        output_tokens: 2,
        cache_read_input_tokens: 7,
      },
    })).toEqual([
      {
        type: "usage",
        usage: {
          inputTokens: 1,
          outputTokens: 2,
          durationMs: 12,
          promptCacheHitTokens: 7,
        },
      },
      {
        type: "done",
        result: "done",
        usage: {
          inputTokens: 1,
          outputTokens: 2,
          durationMs: 12,
          promptCacheHitTokens: 7,
        },
      },
    ]);

    expect(normalizeClaudeCodeEvent({
      type: "result",
      subtype: "error",
      is_error: true,
      result: "boom",
    })[0]).toMatchObject({ type: "error", fatal: true, message: "boom" });
  });

  it("maps system.init session_id and control_request approvals", () => {
    expect(normalizeClaudeCodeEvent({
      type: "system",
      subtype: "init",
      session_id: "sess_abc",
    })).toEqual([{ type: "session_id", sessionId: "sess_abc" }]);

    expect(normalizeClaudeCodeEvent({
      type: "control_request",
      request_id: "req_1",
      tool_name: "Bash",
      input: { command: "ls" },
    })).toEqual([{
      type: "approval_request",
      requestId: "req_1",
      toolName: "Bash",
      input: { command: "ls" },
    }]);
  });
});

describe("normalizeCodexEvent", () => {
  it("maps agent messages, reasoning, tools, and file changes", () => {
    expect(normalizeCodexEvent({
      type: "item.completed",
      item: { id: "i1", type: "agent_message", text: "hi" },
    })).toEqual([
      { type: "text_delta", text: "hi" },
      { type: "assistant_delta", text: "hi" },
    ]);

    expect(normalizeCodexEvent({
      type: "item.completed",
      item: { id: "i2", type: "reasoning", text: "why" },
    })).toEqual([{ type: "reasoning_delta", text: "why" }]);

    expect(normalizeCodexEvent({
      type: "item.started",
      item: {
        id: "i3",
        type: "command_execution",
        command: "ls",
        status: "in_progress",
      },
    })).toEqual([{
      type: "tool_start",
      toolCallId: "i3",
      name: "command_execution",
      input: { command: "ls" },
    }]);

    expect(normalizeCodexEvent({
      type: "item.completed",
      item: {
        id: "i4",
        type: "file_change",
        status: "completed",
        changes: [
          { path: "a.ts", kind: "update" },
          { path: "b.ts", kind: "add" },
        ],
      },
    })).toEqual([
      { type: "diff_preview", path: "a.ts", kind: "update" },
      { type: "file_diff", path: "a.ts", kind: "update" },
      { type: "file_change", path: "a.ts", kind: "update" },
      { type: "diff_preview", path: "b.ts", kind: "add" },
      { type: "file_diff", path: "b.ts", kind: "add" },
      { type: "file_change", path: "b.ts", kind: "add" },
    ]);
  });

  it("maps thread.started to session_id", () => {
    expect(normalizeCodexEvent({
      type: "thread.started",
      thread_id: "thread_1",
    })).toEqual([{ type: "session_id", sessionId: "thread_1" }]);
  });

  it("maps turn.completed usage and treats reconnect errors as non-fatal", () => {
    expect(normalizeCodexEvent({
      type: "turn.completed",
      usage: { input_tokens: 10, output_tokens: 4 },
    })).toEqual([
      { type: "usage", usage: { inputTokens: 10, outputTokens: 4 } },
      {
        type: "done",
        usage: { inputTokens: 10, outputTokens: 4 },
      },
    ]);

    expect(normalizeCodexEvent({
      type: "error",
      message: "Reconnecting... 1/5",
    })).toEqual([{
      type: "error",
      message: "Reconnecting... 1/5",
      fatal: false,
    }]);

    expect(normalizeCodexEvent({
      type: "turn.completed",
      usage: {
        input_tokens: 20,
        output_tokens: 3,
        prompt_cache_hit_tokens: 8,
      },
    })).toEqual([
      {
        type: "usage",
        usage: {
          inputTokens: 20,
          outputTokens: 3,
          promptCacheHitTokens: 8,
        },
      },
      {
        type: "done",
        usage: {
          inputTokens: 20,
          outputTokens: 3,
          promptCacheHitTokens: 8,
        },
      },
    ]);
  });
});

describe("normalizeAcpEvent", () => {
  it("maps tool calls, diffs, assistant deltas, and cached usage", () => {
    expect(
      normalizeAcpEvent({
        sessionUpdate: "agent_message_chunk",
        content: { text: "hi" },
      }),
    ).toEqual([
      { type: "text_delta", text: "hi" },
      { type: "assistant_delta", text: "hi" },
    ]);

    expect(
      normalizeAcpEvent({
        sessionUpdate: "tool_call",
        toolCallId: "tc1",
        title: "Edit",
        rawInput: { path: "a.ts" },
      }),
    ).toEqual([
      {
        type: "tool_start",
        toolCallId: "tc1",
        name: "Edit",
        input: { path: "a.ts" },
      },
    ]);

    expect(
      normalizeAcpEvent({
        sessionUpdate: "tool_call_update",
        toolCallId: "tc1",
        status: "completed",
        content: [{ text: "ok" }],
      }),
    ).toEqual([
      { type: "tool_result", toolCallId: "tc1", output: "ok" },
      { type: "tool_end", toolCallId: "tc1", output: "ok" },
    ]);

    expect(
      normalizeAcpEvent({
        sessionUpdate: "diff",
        path: "src/app.ts",
        diff: "@@ -1 +1 @@\n-a\n+b\n",
      }),
    ).toEqual([
      {
        type: "diff_preview",
        path: "src/app.ts",
        kind: "update",
        diff: "@@ -1 +1 @@\n-a\n+b\n",
      },
      {
        type: "file_diff",
        path: "src/app.ts",
        kind: "update",
        diff: "@@ -1 +1 @@\n-a\n+b\n",
      },
    ]);

    expect(
      normalizeAcpEvent({
        sessionUpdate: "usage_update",
        usage: {
          inputTokens: 40,
          outputTokens: 5,
          promptCacheHitTokens: 12,
        },
      }),
    ).toEqual([
      {
        type: "usage",
        usage: {
          inputTokens: 40,
          outputTokens: 5,
          promptCacheHitTokens: 12,
        },
      },
    ]);
  });
});
