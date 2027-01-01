import type { ParsedEvent } from "./types.ts";

/** BUG: stringly formatting that drops discriminators. */
export function formatEvent(event: ParsedEvent): string {
  if (event.kind === "ping") return "ping";
  if (event.kind === "error") {
    return `error:${event.code ?? "?"}:${event.text ?? ""}`;
  }
  return `message:${event.text ?? ""}`;
}
