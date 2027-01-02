/**
 * X14.1 — evals/telemetry.ts forwards X14 + X14.1 loop counters.
 */

import { describe, expect, it } from "vitest";

import type {
  AgentToolLoopEvent,
  AgentToolLoopResult,
} from "../../services/agent-tool-loop/index.js";
import {
  mergeRunTelemetry,
  telemetryFromToolLoopResult,
} from "../telemetry.js";

function stubResult(
  overrides: Partial<AgentToolLoopResult> & Record<string, unknown> = {},
): AgentToolLoopResult {
  return {
    status: "completed",
    stopReason: "completed",
    finalOutput: "done",
    turns: [],
    events: [],
    fileDiffs: [],
    verifications: [],
    usage: {
      inputTokens: 10,
      outputTokens: 5,
      toolCalls: 2,
    },
    ...overrides,
  } as AgentToolLoopResult;
}

describe("X14.1 telemetry forwarding", () => {
  it("forwards structured X14 / X14.1 counters from the loop result", () => {
    const result = stubResult({
      lastGreenRestored: true,
      lastGreenTerminalRestores: 1,
      midLoopCoverageNudges: 2,
      postGreenAdhocNudges: 1,
      missingTypesPivots: 2,
      crossFileTunnelPivots: 1,
    });

    const tel = telemetryFromToolLoopResult(result);
    expect(tel.lastGreenRestored).toBe(true);
    expect(tel.lastGreenTerminalRestores).toBe(1);
    expect(tel.midLoopCoverageNudges).toBe(2);
    expect(tel.postGreenAdhocNudges).toBe(1);
    expect(tel.missingTypesPivots).toBe(2);
    expect(tel.crossFileTunnelPivots).toBe(1);
  });

  it("derives counters from trajectory events when structured fields are absent", () => {
    const events: AgentToolLoopEvent[] = [
      {
        kind: "missing_types_pivot",
        turn: 3,
        timestamp: "2027-01-01T00:00:00.000Z",
        code: "TS2307",
        target: "node:async_hooks",
        pivotIndex: 1,
      },
      {
        kind: "cross_file_tunnel_pivot",
        turn: 5,
        timestamp: "2027-01-01T00:00:01.000Z",
        stuckPath: "src/lock.ts",
        pivotIndex: 1,
        siblings: ["src/pool.ts"],
      },
      {
        kind: "mid_loop_coverage_gap",
        turn: 4,
        timestamp: "2027-01-01T00:00:02.000Z",
        nudgeIndex: 1,
        missing: ["src/pool.ts"],
      },
      {
        kind: "last_green_recovery",
        turn: 8,
        timestamp: "2027-01-01T00:00:03.000Z",
        restored: true,
        stopReason: "max_turns",
      },
      {
        kind: "tool_result",
        turn: 6,
        callId: "c1",
        toolName: "bash",
        ok: false,
        durationMs: 10,
        content: "[POST_GREEN_ADHOC_NUDGE] wrap up",
        timestamp: "2027-01-01T00:00:04.000Z",
      },
    ];

    const tel = telemetryFromToolLoopResult(stubResult({ events }), events);
    expect(tel.missingTypesPivots).toBe(1);
    expect(tel.crossFileTunnelPivots).toBe(1);
    expect(tel.midLoopCoverageNudges).toBe(1);
    expect(tel.lastGreenTerminalRestores).toBe(1);
    expect(tel.lastGreenRestored).toBe(true);
    expect(tel.postGreenAdhocNudges).toBe(1);
  });

  it("merges X14 / X14.1 counters across runs", () => {
    const merged = mergeRunTelemetry(
      {
        inputTokens: 1,
        outputTokens: 1,
        toolCalls: 1,
        midLoopCoverageNudges: 1,
        missingTypesPivots: 1,
        crossFileTunnelPivots: 1,
        lastGreenRestored: false,
        lastGreenTerminalRestores: 0,
        postGreenAdhocNudges: 1,
      },
      {
        inputTokens: 2,
        outputTokens: 2,
        toolCalls: 2,
        midLoopCoverageNudges: 1,
        missingTypesPivots: 2,
        crossFileTunnelPivots: 1,
        lastGreenRestored: true,
        lastGreenTerminalRestores: 1,
        postGreenAdhocNudges: 0,
      },
    );

    expect(merged.midLoopCoverageNudges).toBe(2);
    expect(merged.missingTypesPivots).toBe(3);
    expect(merged.crossFileTunnelPivots).toBe(2);
    expect(merged.lastGreenRestored).toBe(true);
    expect(merged.lastGreenTerminalRestores).toBe(1);
    expect(merged.postGreenAdhocNudges).toBe(1);
  });
});
