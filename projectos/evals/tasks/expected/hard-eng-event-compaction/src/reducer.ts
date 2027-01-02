import type { Event } from "./types.ts";

export function reduce(
  initial: Record<string, number>,
  events: readonly Event[],
): Record<string, number> {
  const out = { ...initial };
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  for (const e of ordered) {
    const cur = out[e.account] ?? 0;
    if (e.type === "set") out[e.account] = e.amount;
    else if (e.type === "credit") out[e.account] = cur + e.amount;
    else out[e.account] = cur - e.amount;
  }
  return out;
}
