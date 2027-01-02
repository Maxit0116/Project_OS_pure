import type { Item } from "./types.ts";

export function makeItems(n: number): Item[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`,
    seq: i,
    value: `v${i}`,
  }));
}
