/**
 * X4-D — Production stream vocabulary + partial NDJSON buffering + session resume.
 */
import { describe, expect, it } from "vitest";

import {
  normalizeAcpEvent,
  normalizeClaudeCodeEvent,
  normalizeCodexEvent,
} from "../normalize.js";
import {
  PRODUCTION_STREAM_EVENT_TYPES,
  ProductionStreamParser,
  captureSessionIdForResume,
  toProductionStreamEvents,
} from "../production-stream.js";
import { extractResumeSessionId } from "../session-helpers.js";
import type { RuntimeStreamEvent } from "../types.js";

describe("toProductionStreamEvents", () => {
  it("maps the X4-D vocabulary and collapses V10-3 aliases", () => {
    const legacy: RuntimeStreamEvent[] = [
      { type: "session_id", sessionId: "sess_1" },
      { type: "text_delta", text: "Hello" },
      { type: "assistant_delta", text: "Hello" },
      {
        type: "tool_start",
        toolCallId: "t1",
        name: "Edit",
        input: { path: "a.ts" },
      },
      { type: "tool_result", toolCallId: "t1", output: "ok" },
      { type: "tool_end", toolCallId: "t1", output: "ok" },
      {
        type: "diff_preview",
        path: "a.ts",
        kind: "update",
        diff: "@@ -1 +1 @@\n",
      },
      {
        type: "file_diff",
        path: "a.ts",
        kind: "update",
        diff: "@@ -1 +1 @@\n",
      },
      {
        type: "error",
        message: "skipped malformed JSON line",
        fatal: false,
      },
      {
        type: "done",
        result: "done",
        sessionId: "sess_1",
        usage: { inputTokens: 1, outputTokens: 2 },
      },
    ];

    const production = toProductionStreamEvents(legacy);
    expect(production.map((e) => e.type)).toEqual([
      "session_id",
      "token",
      "tool_start",
      "tool_end",
      "file_edit",
      "diagnostic",
      "error",
      "completed",
    ]);
    expect(production[1]).toEqual({ type: "token", text: "Hello" });
    expect(production[4]).toMatchObject({
      type: "file_edit",
      path: "a.ts",
      kind: "update",
    });
    expect(production[5]).toMatchObject({
      type: "diagnostic",
      severity: "warning",
    });
    expect(production[7]).toMatchObject({
      type: "completed",
      result: "done",
      sessionId: "sess_1",
    });
    for (const event of production) {
      expect(PRODUCTION_STREAM_EVENT_TYPES).toContain(event.type);
    }
  });

  it("maps fatal errors without demoting them to diagnostics", () => {
    expect(
      toProductionStreamEvents([
        { type: "error", message: "boom", fatal: true },
      ]),
    ).toEqual([{ type: "error", message: "boom", fatal: true }]);
  });

  it("captures the first session id for --resume across engines", () => {
    const claude = toProductionStreamEvents(
      normalizeClaudeCodeEvent({
        type: "system",
        subtype: "init",
        session_id: "claude_sess",
      }),
    );
    expect(captureSessionIdForResume(claude)).toBe("claude_sess");

    const codex = toProductionStreamEvents(
      normalizeCodexEvent({
        type: "thread.started",
        thread_id: "thread_99",
      }),
    );
    expect(captureSessionIdForResume(codex)).toBe("thread_99");

    expect(
      extractResumeSessionId({
        events: [
          { type: "session_id", sessionId: "from_stream" },
          { type: "completed", result: "x", sessionId: "from_done" },
        ],
      }),
    ).toBe("from_stream");
    expect(
      extractResumeSessionId({
        sessionId: "explicit",
        events: [{ type: "session_id", sessionId: "from_stream" }],
      }),
    ).toBe("explicit");
  });
});

describe("ProductionStreamParser", () => {
  it("buffers partial NDJSON lines and emits production diagnostics", () => {
    const parser = new ProductionStreamParser({
      label: "Claude Code",
      normalize: normalizeClaudeCodeEvent,
      includeLegacy: true,
    });

    expect(
      parser.push(
        '{"type":"system","subtype":"init","session_id":"s1"}\n{"type":"assistant","message":{"content":[{"type":"text","text":"He',
      ).production,
    ).toEqual([{ type: "session_id", sessionId: "s1" }]);
    expect(parser.pending().length).toBeGreaterThan(0);

    const second = parser.push('llo"}]}}\n{not-json\n');
    expect(
      second.production.some((e) => e.type === "token" && e.text === "Hello"),
    ).toBe(true);
    expect(
      second.production.some(
        (e) => e.type === "diagnostic" && /malformed/i.test(e.message),
      ),
    ).toBe(true);
    expect(
      second.legacy.some((e) => e.type === "error" && e.fatal === false),
    ).toBe(true);
  });

  it("normalizes Codex + ACP fixtures into the production vocabulary", () => {
    const codex = new ProductionStreamParser({
      label: "Codex",
      normalize: normalizeCodexEvent,
    });
    const codexEvents = codex.push(
      [
        '{"type":"thread.started","thread_id":"th1"}',
        '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"hi"}}',
        '{"type":"item.completed","item":{"id":"i2","type":"file_change","changes":[{"path":"a.ts","kind":"update","diff":"+x"}]}}',
        '{"type":"turn.completed","usage":{"input_tokens":3,"output_tokens":1}}',
        "",
      ].join("\n"),
    ).production;
    expect(codexEvents.some((e) => e.type === "session_id")).toBe(true);
    expect(codexEvents.some((e) => e.type === "token" && e.text === "hi")).toBe(
      true,
    );
    expect(
      codexEvents.some((e) => e.type === "file_edit" && e.path === "a.ts"),
    ).toBe(true);
    expect(codexEvents.some((e) => e.type === "completed")).toBe(true);
    expect(captureSessionIdForResume(codexEvents)).toBe("th1");

    const acp = new ProductionStreamParser({
      label: "ACP",
      normalize: (raw) => normalizeAcpEvent(raw),
    });
    const acpEvents = acp.push(
      JSON.stringify({
        sessionUpdate: "tool_call",
        toolCallId: "tc1",
        title: "Bash",
        rawInput: { command: "ls" },
      }) +
        "\n" +
        JSON.stringify({
          sessionUpdate: "tool_call_update",
          toolCallId: "tc1",
          status: "completed",
          content: [{ text: "ok" }],
        }) +
        "\n",
    ).production;
    expect(acpEvents).toEqual([
      {
        type: "tool_start",
        toolCallId: "tc1",
        name: "Bash",
        input: { command: "ls" },
      },
      { type: "tool_end", toolCallId: "tc1", output: "ok" },
    ]);
  });
});
