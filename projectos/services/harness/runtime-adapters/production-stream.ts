/**
 * Milestone X4-D — Production stream-event vocabulary for external CLI adapters.
 *
 * Maps the legacy / V10-3 {@link RuntimeStreamEvent} union onto a stable
 * production vocabulary used by workbench / trajectory consumers:
 *   token | tool_start | tool_end | file_edit | diagnostic | session_id |
 *   completed | error
 *
 * Legacy adapters keep emitting `text_delta` / `tool_result` / `done` etc.;
 * this layer is additive and never mutates the source event list.
 */

import { StreamEventParser, type StreamNormalizer } from "./stream-event-parser.js";
import type { RuntimeStreamEvent, RuntimeUsage } from "./types.js";

/** Stable production stream event names (X4-D contract). */
export const PRODUCTION_STREAM_EVENT_TYPES = [
  "token",
  "tool_start",
  "tool_end",
  "file_edit",
  "diagnostic",
  "session_id",
  "completed",
  "error",
] as const;

export type ProductionStreamEventType =
  (typeof PRODUCTION_STREAM_EVENT_TYPES)[number];

export type ProductionStreamEvent =
  | { type: "token"; text: string }
  | {
      type: "tool_start";
      toolCallId: string;
      name: string;
      input?: unknown;
    }
  | {
      type: "tool_end";
      toolCallId: string;
      name?: string;
      output?: string;
      isError?: boolean;
    }
  | {
      type: "file_edit";
      path: string;
      kind: "add" | "update" | "delete";
      diff?: string;
    }
  | {
      type: "diagnostic";
      message: string;
      code?: string;
      severity?: "info" | "warning" | "error";
    }
  | { type: "session_id"; sessionId: string }
  | {
      type: "completed";
      result?: string;
      usage?: RuntimeUsage;
      exitCode?: number | null;
      sessionId?: string;
    }
  | {
      type: "error";
      message: string;
      /** When true the run should stop; transient notices stay false. */
      fatal?: boolean;
    };

/**
 * Convert one legacy / V10-3 runtime event into zero or more production events.
 * Alias pairs (`text_delta` + `assistant_delta`) collapse to a single `token`.
 * Non-fatal `error` events become `diagnostic` (+ a non-fatal `error` kept
 * for consumers that already listen for it).
 */
export function toProductionStreamEvent(
  event: RuntimeStreamEvent,
): ProductionStreamEvent[] {
  switch (event.type) {
    case "text_delta":
    case "token":
      return event.text ? [{ type: "token", text: event.text }] : [];
    case "assistant_delta":
      // Prefer the canonical `text_delta`/`token` sibling when both are present;
      // standalone assistant_delta (rare) still becomes a token.
      return event.text ? [{ type: "token", text: event.text }] : [];
    case "reasoning_delta":
      return event.text
        ? [
            {
              type: "diagnostic",
              message: event.text,
              code: "reasoning_delta",
              severity: "info",
            },
          ]
        : [];
    case "tool_start":
      return [
        {
          type: "tool_start",
          toolCallId: event.toolCallId,
          name: event.name,
          ...(event.input !== undefined ? { input: event.input } : {}),
        },
      ];
    case "tool_result":
    case "tool_end":
      return [
        {
          type: "tool_end",
          toolCallId: event.toolCallId,
          ...(event.name !== undefined ? { name: event.name } : {}),
          ...(event.output !== undefined ? { output: event.output } : {}),
          ...(event.isError ? { isError: true } : {}),
        },
      ];
    case "diff_preview":
    case "file_diff":
    case "file_edit":
      return [
        {
          type: "file_edit",
          path: event.path,
          kind: event.kind,
          ...(event.diff ? { diff: event.diff } : {}),
        },
      ];
    case "file_change":
      return [
        {
          type: "file_edit",
          path: event.path,
          kind: event.kind,
        },
      ];
    case "diagnostic":
      return [
        {
          type: "diagnostic",
          message: event.message,
          ...(event.code !== undefined ? { code: event.code } : {}),
          ...(event.severity !== undefined ? { severity: event.severity } : {}),
        },
      ];
    case "session_id":
      return [{ type: "session_id", sessionId: event.sessionId }];
    case "usage":
      return [
        {
          type: "diagnostic",
          message: `usage input=${event.usage.inputTokens ?? "?"} output=${event.usage.outputTokens ?? "?"}`,
          code: "usage",
          severity: "info",
        },
      ];
    case "done":
    case "completed":
      return [
        {
          type: "completed",
          ...(event.result !== undefined ? { result: event.result } : {}),
          ...(event.usage !== undefined ? { usage: event.usage } : {}),
          ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
          ...(event.sessionId !== undefined
            ? { sessionId: event.sessionId }
            : {}),
        },
      ];
    case "error":
      if (event.fatal === false) {
        return [
          {
            type: "diagnostic",
            message: event.message,
            code: "stream_warning",
            severity: "warning",
          },
          {
            type: "error",
            message: event.message,
            fatal: false,
          },
        ];
      }
      return [
        {
          type: "error",
          message: event.message,
          ...(event.fatal !== undefined ? { fatal: event.fatal } : {}),
        },
      ];
    case "approval_request":
      return [
        {
          type: "diagnostic",
          message: `approval requested for ${event.toolName}`,
          code: "approval_request",
          severity: "info",
        },
      ];
    case "stdout_chunk":
      return [
        {
          type: "diagnostic",
          message: event.text,
          code: "stdout_chunk",
          severity: "info",
        },
      ];
    case "stderr_chunk":
      return [
        {
          type: "diagnostic",
          message: event.text,
          code: "stderr_chunk",
          severity: "warning",
        },
      ];
    case "heartbeat":
      return [
        {
          type: "diagnostic",
          message:
            event.message ??
            `heartbeat elapsed=${event.elapsedMs}ms idle=${event.idleMs}ms`,
          code: "heartbeat",
          severity: "info",
        },
      ];
    case "progress":
      return [
        {
          type: "diagnostic",
          message: event.message,
          code: event.code ?? "progress",
          severity: "info",
        },
      ];
    case "file_mutation_summary":
      return [
        {
          type: "diagnostic",
          message: `files +${event.added} ~${event.updated} -${event.deleted} (${event.paths.length} paths)`,
          code: "file_mutation_summary",
          severity: "info",
        },
      ];
    default:
      return [];
  }
}

/**
 * Map a full legacy event stream into the production vocabulary, collapsing
 * consecutive duplicate aliases (e.g. `text_delta` + `assistant_delta` → one
 * `token`; `tool_result` + `tool_end` → one `tool_end`).
 */
export function toProductionStreamEvents(
  events: readonly RuntimeStreamEvent[],
): ProductionStreamEvent[] {
  const out: ProductionStreamEvent[] = [];
  for (const event of events) {
    // Skip V10-3 / production aliases that would double-emit after the
    // canonical legacy event already produced the production form.
    if (
      event.type === "assistant_delta" ||
      event.type === "tool_end" ||
      event.type === "file_diff" ||
      event.type === "token" ||
      event.type === "file_edit" ||
      event.type === "completed"
    ) {
      // Only emit when no preceding sibling already covered this payload.
      // For streams that ONLY contain the alias (no legacy twin), still emit.
      const last = out[out.length - 1];
      if (event.type === "assistant_delta" || event.type === "token") {
        if (
          last?.type === "token" &&
          "text" in event &&
          last.text === event.text
        ) {
          continue;
        }
      }
      if (event.type === "tool_end") {
        if (
          last?.type === "tool_end" &&
          last.toolCallId === event.toolCallId
        ) {
          continue;
        }
      }
      if (event.type === "file_diff" || event.type === "file_edit") {
        if (
          last?.type === "file_edit" &&
          last.path === event.path &&
          last.kind === event.kind
        ) {
          continue;
        }
      }
      if (event.type === "completed") {
        if (last?.type === "completed") continue;
      }
    }
    out.push(...toProductionStreamEvent(event));
  }
  return out;
}

/**
 * Capture the first canonical session id from a production or legacy stream
 * for `--resume` / checkpoint continuation. Prefers explicit `session_id`
 * events; falls back to `completed.sessionId` / `done.sessionId`.
 */
export function captureSessionIdForResume(
  events: readonly (RuntimeStreamEvent | ProductionStreamEvent)[],
): string | undefined {
  let fromCompleted: string | undefined;
  for (const event of events) {
    if (event.type === "session_id" && event.sessionId.trim()) {
      return event.sessionId.trim();
    }
    if (
      (event.type === "completed" || event.type === "done") &&
      "sessionId" in event &&
      typeof event.sessionId === "string" &&
      event.sessionId.trim() &&
      !fromCompleted
    ) {
      fromCompleted = event.sessionId.trim();
    }
  }
  return fromCompleted;
}

export interface ProductionStreamParserOptions {
  /** Map one parsed JSON object into zero or more legacy runtime events. */
  normalize: StreamNormalizer;
  /** Optional prefix for malformed-line diagnostics. */
  label?: string;
  /** Also forward legacy events (default false — production only). */
  includeLegacy?: boolean;
}

export interface ProductionStreamParserResult {
  production: ProductionStreamEvent[];
  legacy: RuntimeStreamEvent[];
}

/**
 * NDJSON → production events with resilient partial-line buffering.
 * Malformed complete lines become non-fatal `diagnostic` (+ `error`) events.
 */
export class ProductionStreamParser {
  private readonly parser: StreamEventParser;
  private readonly includeLegacy: boolean;

  constructor(options: ProductionStreamParserOptions) {
    this.parser = new StreamEventParser({
      normalize: options.normalize,
      ...(options.label !== undefined ? { label: options.label } : {}),
    });
    this.includeLegacy = options.includeLegacy === true;
  }

  pending(): string {
    return this.parser.pending();
  }

  push(chunk: string): ProductionStreamParserResult {
    return this.project(this.parser.push(chunk));
  }

  flush(): ProductionStreamParserResult {
    return this.project(this.parser.flush());
  }

  private project(legacy: RuntimeStreamEvent[]): ProductionStreamParserResult {
    return {
      production: toProductionStreamEvents(legacy),
      legacy: this.includeLegacy ? legacy : [],
    };
  }
}
