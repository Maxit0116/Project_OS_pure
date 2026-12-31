import type { Event } from "./types.ts";

export function reduce(
  initial: Record<string, number>,
  events: readonly Event[],
): Record<string, number> {
  const out = { ...initial };
  // BUG: does not sort by seq
  for (const e of events) {
    const cur = out[e.account] ?? 0;
    if (e.type === "set") out[e.account] = e.amount;
    else if (e.type === "credit") out[e.account] = cur + e.amount;
    else out[e.account] = cur - e.amount;
  }
  return out;
}
