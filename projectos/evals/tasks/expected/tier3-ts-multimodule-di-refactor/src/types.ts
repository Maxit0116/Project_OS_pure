export type Item = { id: string; payload: string };

export type RepoOpts = { signal?: AbortSignal };

export interface ItemRepository {
  get(id: string, opts?: RepoOpts): Promise<Item | null>;
  put(item: Item, opts?: RepoOpts): Promise<void>;
  delete(id: string, opts?: RepoOpts): Promise<void>;
}

export interface ItemService {
  fetch(id: string, opts?: RepoOpts): Promise<Item | null>;
  update(item: Item, opts?: RepoOpts): Promise<void>;
  remove(id: string, opts?: RepoOpts): Promise<void>;
}

export interface ItemController {
  handleGet(id: string, signal?: AbortSignal): Promise<Item | null>;
  handlePut(item: Item, signal?: AbortSignal): Promise<void>;
  handleDelete(id: string, signal?: AbortSignal): Promise<void>;
}