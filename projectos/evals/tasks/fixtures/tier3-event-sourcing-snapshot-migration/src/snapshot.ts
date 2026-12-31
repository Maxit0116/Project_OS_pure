import type { LedgerSnapshot, StoredEvent } from "./types.ts";
import { replayFull } from "./replay.ts";

/** BUG: off-by-one throughSeq drops the compaction boundary event from tail */
export function compact(
  events: readonly StoredEvent[],
  atSeq: number,
): { snapshot: LedgerSnapshot; tail: StoredEvent[] } {
  const full = replayFull(events);
  // BUG: uses atSeq - 1 so tail still contains event at atSeq (double apply) or drops wrong one
  const throughSeq = atSeq - 1;
  const tail = events.filter((e) => e.seq > atSeq);
  return {
    snapshot: { throughSeq, balanceCents: full.balanceCents },
    tail,
  };
}