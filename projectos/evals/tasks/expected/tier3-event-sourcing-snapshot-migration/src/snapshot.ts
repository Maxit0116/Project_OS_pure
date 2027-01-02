import type { LedgerSnapshot, StoredEvent } from "./types.ts";
import { replayFull } from "./replay.ts";

export function compact(
  events: readonly StoredEvent[],
  atSeq: number,
): { snapshot: LedgerSnapshot; tail: StoredEvent[] } {
  const prefix = events.filter((e) => e.seq <= atSeq);
  const tail = events.filter((e) => e.seq > atSeq);
  const snapBalance = replayFull(prefix).balanceCents;
  return {
    snapshot: { throughSeq: atSeq, balanceCents: snapBalance },
    tail,
  };
}