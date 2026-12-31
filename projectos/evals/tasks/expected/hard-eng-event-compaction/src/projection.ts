import type { Store } from "./types.ts";
import { replay } from "./replay.ts";

export function createProjection(store: Store) {
  let cached = replay(store);
  return {
    get(account: string): number {
      return cached[account] ?? 0;
    },
    refresh(): void {
      cached = replay(store);
    },
  };
}
