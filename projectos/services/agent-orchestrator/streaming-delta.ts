import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import { StreamingDeltaEventSchema } from "../../contracts/run-state.js";
import type { ProviderStreamDelta } from "../model-gateway/streaming.js";

/** Stable registry / picker id for the Path A AgentToolLoop executor. */
export const TOOL_LOOP_EXECUTOR_ID = "tool-loop";
export const TOOL_LOOP_EXECUTOR_LABEL = "Agent Tool Loop";

export function createStreamingDeltaEvent(input: {
  runId: string;
  type: StreamingDeltaEvent["type"];
  delta: string;
  requestId?: string;
  messageId?: string;
  eventId?: string;
  timestamp?: string;
}): StreamingDeltaEvent {
  return StreamingDeltaEventSchema.parse({
    version: "0.1.0",
    eventId: input.eventId ?? `stream_${crypto.randomUUID()}`,
    runId: input.runId,
    timestamp: input.timestamp ?? new Date().toISOString(),
    type: input.type,
    delta: input.delta,
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.messageId ? { messageId: input.messageId } : {}),
  });
}

/**
 * Map a provider stream chunk onto zero or more workbench StreamingDeltaEvents.
 * Usage / finish / error frames are not mirrored (they are not in the contract).
 */
export function streamingDeltasFromProviderDelta(
  runId: string,
  delta: ProviderStreamDelta,
  options: { requestId?: string; messageId?: string } = {},
): StreamingDeltaEvent[] {
  if (!delta.text) return [];
  if (delta.kind === "text") {
    return [
      createStreamingDeltaEvent({
        runId,
        type: "assistant_text_delta",
        delta: delta.text,
        ...(options.requestId ? { requestId: options.requestId } : {}),
        ...(options.messageId ? { messageId: options.messageId } : {}),
      }),
    ];
  }
  if (delta.kind === "reasoning") {
    return [
      createStreamingDeltaEvent({
        runId,
        type: "assistant_reasoning_delta",
        delta: delta.text,
        ...(options.requestId ? { requestId: options.requestId } : {}),
        ...(options.messageId ? { messageId: options.messageId } : {}),
      }),
    ];
  }
  return [];
}
