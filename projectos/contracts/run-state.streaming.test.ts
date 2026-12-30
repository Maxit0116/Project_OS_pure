import { describe, expect, it } from "vitest";

import {
  StreamingDeltaEventSchema,
  isStreamingDeltaEvent,
} from "./run-state.js";

describe("StreamingDeltaEvent", () => {
  it("accepts text and reasoning deltas", () => {
    const text = StreamingDeltaEventSchema.parse({
      version: "0.1.0",
      eventId: "evt_1",
      runId: "run_1",
      timestamp: "2026-12-30T00:00:00.000Z",
      type: "assistant_text_delta",
      delta: "Hi",
      messageId: "msg_1",
    });
    expect(text.type).toBe("assistant_text_delta");
    expect(
      isStreamingDeltaEvent({
        version: "0.1.0",
        eventId: "evt_2",
        runId: "run_1",
        timestamp: "2026-12-30T00:00:00.000Z",
        type: "assistant_reasoning_delta",
        delta: "plan",
      }),
    ).toBe(true);
  });

  it("rejects empty deltas and durable run event shapes", () => {
    expect(
      StreamingDeltaEventSchema.safeParse({
        version: "0.1.0",
        eventId: "evt_1",
        runId: "run_1",
        timestamp: "2026-12-30T00:00:00.000Z",
        type: "assistant_text_delta",
        delta: "",
      }).success,
    ).toBe(false);
    expect(
      isStreamingDeltaEvent({
        eventId: "evt_1",
        runId: "run_1",
        timestamp: "2026-12-30T00:00:00.000Z",
        type: "run_started",
      }),
    ).toBe(false);
  });
});
