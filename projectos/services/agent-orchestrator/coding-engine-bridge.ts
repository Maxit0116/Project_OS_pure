import type { AgentRunEvent } from "../../contracts/events.js";
import { AgentActionEventSchema } from "../../contracts/events.js";
import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import type {
  CodingRuntimeStreamEvent,
  RuntimeStreamEvent,
} from "../harness/runtime-adapters/types.js";
import { createStreamingDeltaEvent } from "./streaming-delta.js";

export interface CodingEngineBridgeSinks {
  onStreamingDelta?: (event: StreamingDeltaEvent) => void;
  onAgentRunEvent?: (event: AgentRunEvent) => void;
}

/**
 * Bridge a Path C normalized stream event into orchestrator IPC channels:
 * - text/reasoning → StreamingDeltaEvent
 * - tool_result → mcp_tool_call action event
 * - approval_request → tool_policy_decision(ask)
 * - everything → short harness progress string (returned)
 */
export function bridgeCodingStreamEvent(
  runId: string,
  event: CodingRuntimeStreamEvent | RuntimeStreamEvent,
  sinks: CodingEngineBridgeSinks = {},
): string | undefined {
  switch (event.type) {
    case "text_delta": {
      if (event.text) {
        sinks.onStreamingDelta?.(
          createStreamingDeltaEvent({
            runId,
            type: "assistant_text_delta",
            delta: event.text,
          }),
        );
      }
      return event.text.slice(0, 240) || undefined;
    }
    case "reasoning_delta": {
      if (event.text) {
        sinks.onStreamingDelta?.(
          createStreamingDeltaEvent({
            runId,
            type: "assistant_reasoning_delta",
            delta: event.text,
          }),
        );
      }
      return event.text
        ? `thinking: ${event.text.slice(0, 200)}`
        : undefined;
    }
    case "tool_start":
      return `tool ${event.name}`;
    case "tool_result": {
      const status = event.isError ? "failed" : "completed";
      const payload = {
        serverId: "coding-engine",
        toolName: event.name ?? "tool",
        callId: event.toolCallId,
        status: status as "completed" | "failed",
        durationMs: 0,
        ...(event.isError && event.output
          ? { error: event.output.slice(0, 2_048) }
          : {}),
        ...(event.output && !event.isError
          ? { resultBytes: Buffer.byteLength(event.output, "utf8") }
          : {}),
      };
      const action = AgentActionEventSchema.parse({
        eventId: `evt_${crypto.randomUUID()}`,
        runId,
        timestamp: new Date().toISOString(),
        type: "mcp_tool_call",
        payload,
      });
      sinks.onAgentRunEvent?.(action);
      return event.isError
        ? `tool ${event.name ?? event.toolCallId} failed`
        : `tool ${event.name ?? event.toolCallId} finished`;
    }
    case "diff_preview":
      return `diff ${event.kind} ${event.path}`;
    case "file_change":
      return `${event.kind} ${event.path}`;
    case "approval_request": {
      const action = AgentActionEventSchema.parse({
        eventId: `evt_${crypto.randomUUID()}`,
        runId,
        timestamp: new Date().toISOString(),
        type: "tool_policy_decision",
        payload: {
          tool: event.toolName,
          decision: "ask",
          reason: event.reason?.trim() || `Approval required for ${event.toolName}`,
          approvalId: event.requestId,
        },
      });
      sinks.onAgentRunEvent?.(action);
      return `approval ${event.toolName}`;
    }
    case "session_id":
      return `session ${event.sessionId}`;
    case "usage":
      return undefined;
    case "done":
      return event.result ? event.result.slice(0, 240) : undefined;
    case "error":
      return event.message.slice(0, 240);
    default:
      return undefined;
  }
}
