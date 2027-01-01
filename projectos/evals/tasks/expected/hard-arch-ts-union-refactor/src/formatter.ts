import type { ParsedEvent } from "./types.ts";

export function formatEvent(event: ParsedEvent): string {
  switch (event.kind) {
    case "ping":
      return "ping";
    case "error":
      return `error:${event.code}:${event.text}`;
    case "message":
      return `message:${event.text}`;
    default: {
      const _exhaustive: never = event;
      return String(_exhaustive);
    }
  }
}
