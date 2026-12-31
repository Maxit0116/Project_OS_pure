import type { Item, ItemController, ItemService } from "./types.ts";

export function createItemController(service: ItemService): ItemController {
  return {
    async handleGet(id: string, signal?: AbortSignal): Promise<Item | null> {
      void signal;
      // BUG: never consults signal; calls sync service
      return service.fetch(id);
    },
    async handlePut(item: Item, signal?: AbortSignal): Promise<void> {
      void signal;
      service.update(item);
    },
    async handleDelete(id: string, signal?: AbortSignal): Promise<void> {
      void signal;
      service.remove(id);
    },
  };
}