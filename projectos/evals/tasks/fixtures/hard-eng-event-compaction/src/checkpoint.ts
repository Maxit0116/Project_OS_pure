import type { Store } from "./types.ts";
import { reduce } from "./reducer.ts";

export function loadSnapshot(store: Store): { seq: number; balances: Record<string, number> } {
  if (!store.snapshot) return { seq: 0, balances: {} };
  return { seq: store.snapshot.seq, balances: { ...store.snapshot.balances } };
}

export function compact(store: Store, upToSeq: number): void {
  const base = loadSnapshot(store);
  // BUG: includes events with seq <= snapshot without filtering correctly;
  // also drops events at boundary incorrectly
  const applied = store.events.filter((e) => e.seq < upToSeq);
  const balances = reduce(base.balances, applied);
  store.snapshot = { seq: upToSeq, balances };
  // BUG: keeps events <= upToSeq instead of > upToSeq (or drops the boundary event)
  store.events = store.events.filter((e) => e.seq >= upToSeq);
}
