import { describe, expect, it } from "vitest";

import {
  createStreamingDeltaEvent,
  streamingDeltasFromProviderDelta,
  TOOL_LOOP_EXECUTOR_ID,
} from "./streaming-delta.js";

describe("streaming-delta helpers", () => {
  it("exports the stable tool-loop executor id", () => {
    expect(TOOL_LOOP_EXECUTOR_ID).toBe("tool-loop");
  });

  it("builds a strict StreamingDeltaEvent", () => {
    const event = createStreamingDeltaEvent({
      runId: "run_1",
      type: "assistant_text_delta",
      delta: "Hello",
      requestId: "req_1",
    });
    expect(event).toMatchObject({
      version: "0.1.0",
      runId: "run_1",
      type: "assistant_text_delta",
      delta: "Hello",
      requestId: "req_1",
    });
    expect(event.eventId.length).toBeGreaterThan(0);
  });

  it("maps provider text/reasoning deltas and ignores usage/finish", () => {
    expect(
      streamingDeltasFromProviderDelta("run_1", { kind: "text", text: "Hi" }),
    ).toEqual([
      expect.objectContaining({
        type: "assistant_text_delta",
        delta: "Hi",
        runId: "run_1",
      }),
    ]);
    expect(
      streamingDeltasFromProviderDelta("run_1", {
        kind: "reasoning",
        text: "think",
      }),
    ).toEqual([
      expect.objectContaining({
        type: "assistant_reasoning_delta",
        delta: "think",
      }),
    ]);
    expect(
      streamingDeltasFromProviderDelta("run_1", {
        kind: "usage",
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
    ).toEqual([]);
    expect(
      streamingDeltasFromProviderDelta("run_1", {
        kind: "finish",
        finishReason: "stop",
      }),
    ).toEqual([]);
  });
});
