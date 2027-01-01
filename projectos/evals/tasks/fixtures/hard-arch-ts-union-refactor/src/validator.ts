import type { ParsedEvent, Result } from "./types.ts";

/** BUG: does not exhaustively narrow; allows message without text. */
export function validateEvent(event: ParsedEvent): Result<ParsedEvent> {
  if (event.kind === "ping") return { ok: true, value: event };
  if (event.kind === "error") {
    if (event.code === undefined) return { ok: false, error: "missing code" };
    return { ok: true, value: event };
  }
  // message or unknown
  return { ok: true, value: event };
}
