import type { ApplyResult, LedgerSnapshot, StoredEvent } from "./types.ts";
import { toV2 } from "./upcast.ts";

function applyEvent(balance: number, event: ReturnType<typeof toV2>): number {
  const delta = event.kind === "credit" ? event.amountCents : -event.amountCents;
  return balance + delta;
}

/** BUG: applies snapshot balance then replays entire log (double-apply) */
export function replayFromSnapshot(
  snapshot: LedgerSnapshot,
  events: readonly StoredEvent[],
): ApplyResult {
  let balance = snapshot.balanceCents;
  for (const raw of events) {
    const ev = toV2(raw);
    if (ev.seq <= snapshot.throughSeq) continue;
    balance = applyEvent(balance, ev);
  }
  // BUG: also replays full history again ignoring snapshot boundary
  for (const raw of events) {
    balance = applyEvent(balance, toV2(raw));
  }
  return { balanceCents: balance };
}

export function replayFull(events: readonly StoredEvent[]): ApplyResult {
  let balance = 0;
  for (const raw of events) {
    balance = applyEvent(balance, toV2(raw));
  }
  return { balanceCents: balance };
}