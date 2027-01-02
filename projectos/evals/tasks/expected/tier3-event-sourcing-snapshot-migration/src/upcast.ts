import type { EventV1, EventV2, StoredEvent } from "./types.ts";

export function toV2(event: StoredEvent): EventV2 {
  if (event.schema === 2) return event;
  const v1 = event as EventV1;
  return {
    schema: 2,
    seq: v1.seq,
    kind: v1.kind,
    amountCents: v1.amount * 100,
  };
}