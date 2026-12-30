import { describe, expect, it, vi } from "vitest";

import {
  providerDeltaToStreamingEvent,
  StreamingDeltaHub,
  toolLoopEventProgressMessage,
} from "./tool-loop-streaming.js";

describe("tool-loop streaming helpers", () => {
  it("maps provider text/reasoning deltas into StreamingDeltaEvent", () => {
    const text = providerDeltaToStreamingEvent("run_1", {
      kind: "text",
      text: "Hello",
    });
    expect(text).toMatchObject({
      version: "0.1.0",
      runId: "run_1",
      type: "assistant_text_delta",
      delta: "Hello",
    });

    const reasoning = providerDeltaToStreamingEvent("run_1", {
      kind: "reasoning",
      text: "thinking…",
    });
    expect(reasoning?.type).toBe("assistant_reasoning_delta");

    expect(
      providerDeltaToStreamingEvent("run_1", { kind: "usage", usage: { outputTokens: 1 } }),
    ).toBeUndefined();
    expect(
      providerDeltaToStreamingEvent("run_1", { kind: "text", text: "" }),
    ).toBeUndefined();
  });

  it("summarizes tool-loop events for progress lines", () => {
    expect(
      toolLoopEventProgressMessage({
        kind: "tool_call",
        turn: 1,
        callId: "c1",
        toolName: "read_file",
        arguments: {},
        timestamp: new Date().toISOString(),
      }),
    ).toBe("tool read_file");
    expect(
      toolLoopEventProgressMessage({
        kind: "tool_result",
        turn: 1,
        callId: "c1",
        toolName: "edit_patch",
        ok: false,
        durationMs: 1,
        content: "fail",
        timestamp: new Date().toISOString(),
      }),
    ).toBe("tool edit_patch failed");
  });

  it("fans out through StreamingDeltaHub without throwing on sink errors", () => {
    const hub = new StreamingDeltaHub();
    const sink = vi.fn(() => {
      throw new Error("observer boom");
    });
    hub.setSink(sink);
    const event = providerDeltaToStreamingEvent("run_x", {
      kind: "text",
      text: "chunk",
    })!;
    expect(() => hub.emit("run_x", event)).not.toThrow();
    expect(sink).toHaveBeenCalledWith("run_x", event);
    hub.clearSink();
    expect(() => hub.emit("run_x", event)).not.toThrow();
  });
});
