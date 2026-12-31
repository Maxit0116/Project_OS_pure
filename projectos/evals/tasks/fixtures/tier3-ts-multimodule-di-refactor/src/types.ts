export type Item = { id: string; payload: string };

export interface ItemRepository {
  get(id: string): Item | null;
  put(item: Item): void;
  delete(id: string): void;
}

export interface ItemService {
  fetch(id: string): Item | null;
  update(item: Item): void;
  remove(id: string): void;
}

export interface ItemController {
  handleGet(id: string, signal?: AbortSignal): Promise<Item | null>;
  handlePut(item: Item, signal?: AbortSignal): Promise<void>;
  handleDelete(id: string, signal?: AbortSignal): Promise<void>;
}