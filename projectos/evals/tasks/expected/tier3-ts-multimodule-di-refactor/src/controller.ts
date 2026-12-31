import type { Item, ItemController, ItemService } from "./types.ts";

function optsFrom(signal?: AbortSignal) {
  return signal ? { signal } : {};
}

export function createItemController(service: ItemService): ItemController {
  return {
    handleGet(id: string, signal?: AbortSignal): Promise<Item | null> {
      return service.fetch(id, optsFrom(signal));
    },
    handlePut(item: Item, signal?: AbortSignal): Promise<void> {
      return service.update(item, optsFrom(signal));
    },
    handleDelete(id: string, signal?: AbortSignal): Promise<void> {
      return service.remove(id, optsFrom(signal));
    },
  };
}