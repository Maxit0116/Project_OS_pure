import type { Item, Page } from "./types.ts";
import { paginate } from "./window.ts";

export type ChunkHandler = (items: Item[]) => void | Promise<void>;

/**
 * Concurrent drain of paginated stream.
 * BUGS:
 * - overlapping in-flight pages can double-emit the boundary item
 * - final chunk may never flush when nextCursor is null mid-flight
 */
export async function drainAll(
  items: readonly Item[],
  limit: number,
  onChunk: ChunkHandler,
  concurrency = 2,
): Promise<Item[]> {
  const out: Item[] = [];
  let cursor: string | null = null;
  let done = false;
  const workers: Promise<void>[] = [];

  const runWorker = async () => {
    while (!done) {
      let page: Page;
      // BUG: no mutex — concurrent workers share cursor and race
      page = paginate(items, { limit, cursor });
      cursor = page.nextCursor;
      if (page.items.length === 0) {
        done = true;
        break;
      }
      if (page.nextCursor == null) done = true;
      await onChunk(page.items);
      out.push(...page.items);
    }
  };

  for (let i = 0; i < concurrency; i++) workers.push(runWorker());
  await Promise.all(workers);
  return out;
}
