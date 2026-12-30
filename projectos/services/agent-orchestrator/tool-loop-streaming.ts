import type { StreamingDeltaEvent } from "../../contracts/run-state.js";
import { StreamingDeltaEventSchema } from "../../contracts/run-state.js";
import type { ProviderStreamDelta } from "../model-gateway/streaming.js";
import type { AgentToolLoopEvent } from "../agent-tool-loop/types.js";

let streamingSeq = 0;

function nextEventId(runId: string): string {
  streamingSeq += 1;
  return `stream_${runId}_${streamingSeq}_${Date.now().toString(36)}`;
}

/**
 * Map a provider stream delta into the workbench `StreamingDeltaEvent` shape.
 * Only text / reasoning fragments become live IPC frames.
 */
export function providerDeltaToStreamingEvent(
  runId: string,
  delta: ProviderStreamDelta,
  extras?: { requestId?: string; messageId?: string },
): StreamingDeltaEvent | undefined {
  if (delta.kind !== "text" && delta.kind !== "reasoning") return undefined;
  const text = delta.text?.trim() ? delta.text : undefined;
  if (!text) return undefined;
  return StreamingDeltaEventSchema.parse({
    version: "0.1.0",
    eventId: nextEventId(runId),
    runId,
    timestamp: new Date().toISOString(),
    type:
      delta.kind === "reasoning"
        ? "assistant_reasoning_delta"
        : "assistant_text_delta",
    delta: text,
    ...(extras?.requestId ? { requestId: extras.requestId } : {}),
    ...(extras?.messageId ? { messageId: extras.messageId } : {}),
  });
}

/** Short progress line for ExecutorEvent / step summaries from tool-loop events. */
export function toolLoopEventProgressMessage(
  event: AgentToolLoopEvent,
): string | undefined {
  switch (event.kind) {
    case "turn_started":
      return `tool-loop turn ${event.turn} started`;
    case "turn_completed":
      return `tool-loop turn ${event.turn} completed`;
    case "tool_call":
      return `tool ${event.toolName}`;
    case "tool_result":
      return event.ok
        ? `tool ${event.toolName} finished`
        : `tool ${event.toolName} failed`;
    case "file_diff":
      return `diff ${event.path}`;
    case "verification":
      return event.ok
        ? `verification ok: ${event.summary.slice(0, 160)}`
        : `verification failed: ${event.summary.slice(0, 160)}`;
    case "budget":
      return `budget ${event.reason}: ${event.detail.slice(0, 160)}`;
    default:
      return undefined;
  }
}

/**
 * Mutable fan-out so the executor adapter (registered before the orchestrator)
 * can emit streaming deltas once LocalApi wires the sink.
 */
export class StreamingDeltaHub {
  private sink: ((runId: string, event: StreamingDeltaEvent) => void) | undefined;

  setSink(sink: (runId: string, event: StreamingDeltaEvent) => void): void {
    this.sink = sink;
  }

  clearSink(): void {
    this.sink = undefined;
  }

  emit(runId: string, event: StreamingDeltaEvent): void {
    try {
      this.sink?.(runId, event);
    } catch {
      // Observers must not break the coding loop.
    }
  }
}
