import { describe, expect, it } from "vitest";

import { normalizeClaudeCodeEvent } from "./normalize.js";
import {
  extractFinalResultText,
  extractLatestUsage,
  StreamEventParser,
} from "./stream-event-parser.js";

describe("StreamEventParser", () => {
  it("handles partial chunks and surfaces malformed lines as non-fatal warnings", () => {
    const parser = new StreamEventParser({
      label: "Claude Code",
      normalize: normalizeClaudeCodeEvent,
    });
    const first = parser.push(
      '{"type":"assistant","message":{"content":[{"type":"text","text":"He',
    );
    expect(first).toEqual([]);
    expect(parser.pending().length).toBeGreaterThan(0);

    const second = parser.push('llo"}]}}\n{not-json\n');
    expect(second.some((e) => e.type === "text_delta" && e.text === "Hello")).toBe(
      true,
    );
    const warning = second.find((e) => e.type === "error" && e.fatal === false);
    expect(warning?.type).toBe("error");
    if (warning?.type === "error") {
      expect(warning.message).toMatch(/malformed JSON line/i);
      expect(warning.fatal).toBe(false);
    }

    const flushed = parser.flush();
    expect(
      flushed.every((e) => e.type !== "error" || e.fatal === false),
    ).toBe(true);
  });

  it("extracts usage + final result from a tool-use success stream", () => {
    const parser = new StreamEventParser({
      label: "Claude Code",
      normalize: normalizeClaudeCodeEvent,
    });
    const events = parser.push(
      [
        '{"type":"system","subtype":"init","session_id":"s1"}',
        '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read","input":{"path":"a.ts"}}]}}',
        '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}',
        '{"type":"result","subtype":"success","result":"done","usage":{"input_tokens":4,"output_tokens":2},"total_cost_usd":0.01}',
        "",
      ].join("\n"),
    );
    expect(events.some((e) => e.type === "session_id")).toBe(true);
    expect(events.some((e) => e.type === "tool_start" && e.name === "Read")).toBe(
      true,
    );
    expect(events.some((e) => e.type === "tool_result")).toBe(true);
    expect(events.some((e) => e.type === "usage")).toBe(true);
    expect(extractFinalResultText(events)).toBe("done");
    expect(extractLatestUsage(events)).toMatchObject({
      inputTokens: 4,
      outputTokens: 2,
      totalCostUsd: 0.01,
    });
  });
});
