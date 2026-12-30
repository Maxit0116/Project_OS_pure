import { describe, expect, it, vi } from "vitest";

import type { AgentRunEvent } from "../../contracts/events.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import { bridgeCodingStreamEvent } from "./coding-engine-bridge.js";

describe("bridgeCodingStreamEvent", () => {
  it("maps text/reasoning to streaming deltas", () => {
    const deltas: StreamingDeltaEvent[] = [];
    bridgeCodingStreamEvent("run_1", { type: "text_delta", text: "hello" }, {
      onStreamingDelta: (event) => deltas.push(event),
    });
    bridgeCodingStreamEvent(
      "run_1",
      { type: "reasoning_delta", text: "think" },
      { onStreamingDelta: (event) => deltas.push(event) },
    );
    expect(deltas).toEqual([
      expect.objectContaining({
        runId: "run_1",
        type: "assistant_text_delta",
        delta: "hello",
      }),
      expect.objectContaining({
        runId: "run_1",
        type: "assistant_reasoning_delta",
        delta: "think",
      }),
    ]);
  });

  it("maps tool_result and approval_request to AgentRunEvents", () => {
    const events: AgentRunEvent[] = [];
    const onAgentRunEvent = vi.fn((event: AgentRunEvent) => events.push(event));
    bridgeCodingStreamEvent(
      "run_1",
      {
        type: "tool_result",
        toolCallId: "c1",
        name: "edit_file",
        output: "ok",
      },
      { onAgentRunEvent },
    );
    bridgeCodingStreamEvent(
      "run_1",
      {
        type: "approval_request",
        requestId: "appr_1",
        toolName: "bash",
        reason: "needs approval",
      },
      { onAgentRunEvent },
    );
    expect(events[0]).toMatchObject({
      type: "mcp_tool_call",
      payload: expect.objectContaining({
        toolName: "edit_file",
        callId: "c1",
        status: "completed",
      }),
    });
    expect(events[1]).toMatchObject({
      type: "tool_policy_decision",
      payload: expect.objectContaining({
        tool: "bash",
        decision: "ask",
        approvalId: "appr_1",
      }),
    });
  });

  it("returns short progress strings for session and diff events", () => {
    expect(
      bridgeCodingStreamEvent("run_1", {
        type: "session_id",
        sessionId: "sess_9",
      }),
    ).toBe("session sess_9");
    expect(
      bridgeCodingStreamEvent("run_1", {
        type: "diff_preview",
        path: "a.ts",
        kind: "update",
      }),
    ).toBe("diff update a.ts");
  });
});
