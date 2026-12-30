import type { Priority } from "../core/types.ts";

/** Distractor: static weight table. */
export function priorityWeight(p: Priority): number {
  return p + 1;
}
