import type { EventV2, StoredEvent } from "./types.ts";

/** BUG: returns v1 events unchanged instead of upcasting to v2 */
export function toV2(event: StoredEvent): EventV2 {
  if (event.schema === 2) return event;
  return event as unknown as EventV2;
}