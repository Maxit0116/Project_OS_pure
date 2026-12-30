import { describe, expect, it } from "vitest";

import { normalizeClaudeCodeEvent, normalizeCodexEvent } from "./normalize.js";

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
      { type: "tool_start", toolCallId: "t1", name: "Read", input: { path: "a.ts" } },
    ]);
  });

  it("maps user tool_result and stream_event deltas", () => {
    expect(normalizeClaudeCodeEvent({
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: "t1", content: "ok", is_error: false }],
      },
    })).toEqual([{ type: "tool_result", toolCallId: "t1", output: "ok" }]);

    expect(normalizeClaudeCodeEvent({
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "x" } },
    })).toEqual([{ type: "text_delta", text: "x" }]);
  });

  it("maps success and error result lines", () => {
    expect(normalizeClaudeCodeEvent({
      type: "result",
      subtype: "success",
      result: "done",
      duration_ms: 12,
      usage: { input_tokens: 1, output_tokens: 2 },
    })).toEqual([{
      type: "done",
      result: "done",
      usage: { inputTokens: 1, outputTokens: 2, durationMs: 12 },
    }]);

    expect(normalizeClaudeCodeEvent({
      type: "result",
      subtype: "error",
      is_error: true,
      result: "boom",
    })[0]).toMatchObject({ type: "error", fatal: true, message: "boom" });
  });
});

describe("normalizeCodexEvent", () => {
  it("maps agent messages, reasoning, tools, and file changes", () => {
    expect(normalizeCodexEvent({
      type: "item.completed",
      item: { id: "i1", type: "agent_message", text: "hi" },
    })).toEqual([{ type: "text_delta", text: "hi" }]);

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
      { type: "file_change", path: "a.ts", kind: "update" },
      { type: "file_change", path: "b.ts", kind: "add" },
    ]);
  });

  it("maps turn.completed usage and treats reconnect errors as non-fatal", () => {
    expect(normalizeCodexEvent({
      type: "turn.completed",
      usage: { input_tokens: 10, output_tokens: 4 },
    })).toEqual([{
      type: "done",
      usage: { inputTokens: 10, outputTokens: 4 },
    }]);

    expect(normalizeCodexEvent({
      type: "error",
      message: "Reconnecting... 1/5",
    })).toEqual([{
      type: "error",
      message: "Reconnecting... 1/5",
      fatal: false,
    }]);
  });
});
