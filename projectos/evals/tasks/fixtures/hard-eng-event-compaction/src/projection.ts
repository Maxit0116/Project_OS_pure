import type { Store } from "./types.ts";
import { replay } from "./replay.ts";

export function createProjection(store: Store) {
  // BUG: caches once and refresh doesn't recompute from store
  let cached = replay(store);
  return {
    get(account: string): number {
      return cached[account] ?? 0;
    },
    refresh(): void {
      // no-op bug
      void store;
    },
  };
}
