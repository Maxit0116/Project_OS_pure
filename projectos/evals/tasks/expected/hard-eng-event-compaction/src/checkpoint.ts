import type { Store } from "./types.ts";
import { reduce } from "./reducer.ts";

export function loadSnapshot(store: Store): { seq: number; balances: Record<string, number> } {
  if (!store.snapshot) return { seq: 0, balances: {} };
  return { seq: store.snapshot.seq, balances: { ...store.snapshot.balances } };
}

export function compact(store: Store, upToSeq: number): void {
  const base = loadSnapshot(store);
  const toApply = store.events.filter(
    (e) => e.seq > base.seq && e.seq <= upToSeq,
  );
  const balances = reduce(base.balances, toApply);
  store.snapshot = { seq: upToSeq, balances };
  store.events = store.events
    .filter((e) => e.seq > upToSeq)
    .sort((a, b) => a.seq - b.seq);
}
