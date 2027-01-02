import type { Item, ItemRepository, ItemService, RepoOpts } from "./types.ts";

export function createItemService(repo: ItemRepository): ItemService {
  return {
    fetch(id: string, opts?: RepoOpts): Promise<Item | null> {
      return repo.get(id, opts);
    },
    update(item: Item, opts?: RepoOpts): Promise<void> {
      return repo.put(item, opts);
    },
    remove(id: string, opts?: RepoOpts): Promise<void> {
      return repo.delete(id, opts);
    },
  };
}