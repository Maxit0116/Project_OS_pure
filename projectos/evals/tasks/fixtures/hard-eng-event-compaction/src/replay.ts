import type { Store } from "./types.ts";
import { loadSnapshot } from "./checkpoint.ts";
import { reduce } from "./reducer.ts";

/** BUG: wrong exported return type (fails tsc) and applies full event log without snapshot cutoff / ordering. */
export function replay(store: Store): number {
  const snap = loadSnapshot(store);
  void snap;
  return reduce({}, store.events).a ?? 0;
}