export type { Item, ItemRepository, ItemService, ItemController } from "./types.ts";
export { createInMemoryRepository } from "./repository.ts";
export { createItemService } from "./service.ts";
export { createItemController } from "./controller.ts";

import { createInMemoryRepository } from "./repository.ts";
import { createItemService } from "./service.ts";
import { createItemController } from "./controller.ts";

export function createStack() {
  const repo = createInMemoryRepository();
  const service = createItemService(repo);
  const controller = createItemController(service);
  return { repo, service, controller };
}