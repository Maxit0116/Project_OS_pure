import type { ApplyResult, EventV2, LedgerSnapshot, StoredEvent } from "./types.ts";
import { toV2 } from "./upcast.ts";

function applyEvent(balance: number, event: EventV2): number {
  const delta = event.kind === "credit" ? event.amountCents : -event.amountCents;
  return balance + delta;
}

export function replayFromSnapshot(
  snapshot: LedgerSnapshot,
  events: readonly StoredEvent[],
): ApplyResult {
  let balance = snapshot.balanceCents;
  const ordered = [...events]
    .map(toV2)
    .filter((e) => e.seq > snapshot.throughSeq)
    .sort((a, b) => a.seq - b.seq);
  for (const ev of ordered) {
    balance = applyEvent(balance, ev);
  }
  return { balanceCents: balance };
}

export function replayFull(events: readonly StoredEvent[]): ApplyResult {
  let balance = 0;
  const ordered = [...events].map(toV2).sort((a, b) => a.seq - b.seq);
  for (const ev of ordered) {
    balance = applyEvent(balance, ev);
  }
  return { balanceCents: balance };
}