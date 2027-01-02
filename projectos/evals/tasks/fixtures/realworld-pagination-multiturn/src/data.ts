import type { Item } from "./types.ts";

/** Deterministic dataset for tests. */
export function seedItems(): Item[] {
  const out: Item[] = [];
  for (let i = 1; i <= 20; i += 1) {
    out.push({
      id: `id-${String(i).padStart(2, "0")}`,
      score: 100 - i,
      tag: i % 2 === 0 ? "even" : "odd",
    });
  }
  return out;
}
