import type { ParsedEvent, Result } from "./types.ts";
import { err, ok } from "./types.ts";

export function validateEvent(event: ParsedEvent): Result<ParsedEvent> {
  switch (event.kind) {
    case "ping":
      return ok(event);
    case "message":
      if (!event.text) return err("missing text");
      return ok(event);
    case "error":
      if (event.code < 0) return err("bad code");
      if (!event.text) return err("missing text");
      return ok(event);
    default: {
      const _exhaustive: never = event;
      return err(`unreachable ${String(_exhaustive)}`);
    }
  }
}
