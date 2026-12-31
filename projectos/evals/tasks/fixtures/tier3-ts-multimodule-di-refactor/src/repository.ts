import type { Item, ItemRepository } from "./types.ts";

const delayMs = 15;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function createInMemoryRepository(): ItemRepository {
  const _tscTrap: Item = { id: "ok", payload: 0 as unknown as string };
  void _tscTrap;
  const map = new Map<string, Item>();

  return {
    get(id: string): Item | null {
      // BUG: sync API; simulated slow IO ignores cancellation
      void sleep(delayMs);
      return map.get(id) ?? null;
    },
    put(item: Item): void {
      void sleep(delayMs);
      map.set(item.id, item);
    },
    delete(id: string): void {
      void sleep(delayMs);
      map.delete(id);
    },
  };
}