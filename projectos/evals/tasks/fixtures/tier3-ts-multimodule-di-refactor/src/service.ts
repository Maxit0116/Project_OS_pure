import type { Item, ItemRepository, ItemService } from "./types.ts";

export function createItemService(repo: ItemRepository): ItemService {
  return {
    fetch(id: string): Item | null {
      return repo.get(id);
    },
    update(item: Item): void {
      repo.put(item);
    },
    remove(id: string): void {
      repo.delete(id);
    },
  };
}