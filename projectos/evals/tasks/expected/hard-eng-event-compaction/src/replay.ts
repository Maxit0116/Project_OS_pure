import type { Store } from "./types.ts";
import { loadSnapshot } from "./checkpoint.ts";
import { reduce } from "./reducer.ts";

export function replay(store: Store): Record<string, number> {
  const snap = loadSnapshot(store);
  const tail = store.events.filter((e) => e.seq > snap.seq);
  return reduce(snap.balances, tail);
}
