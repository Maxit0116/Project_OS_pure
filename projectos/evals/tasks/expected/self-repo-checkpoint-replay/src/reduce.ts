import type { EventRecord } from "./types.ts";

export function reduceEvent(values: Record<string, string>, e: EventRecord): Record<string, string> {
  const next = { ...values };
  if (e.type === "set") next[e.payload] = "1";
  if (e.type === "del") delete next[e.payload];
  return next;
}
