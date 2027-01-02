import type { Item, Page } from "./types.ts";
import { paginate } from "./window.ts";

export type ChunkHandler = (items: Item[]) => void | Promise<void>;

export async function drainAll(
  items: readonly Item[],
  limit: number,
  onChunk: ChunkHandler,
  concurrency = 2,
): Promise<Item[]> {
  const out: Item[] = [];
  let cursor: string | null = null;
  let done = false;
  let gate: Promise<void> = Promise.resolve();

  const withGate = async <T>(fn: () => T): Promise<T> => {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = gate;
    gate = next;
    await prev;
    try {
      return fn();
    } finally {
      release();
    }
  };

  const takePage = (): Page | null => {
    if (done) return null;
    const page = paginate(items, { limit, cursor });
    if (page.items.length === 0) {
      done = true;
      return null;
    }
    cursor = page.nextCursor;
    if (page.nextCursor == null) done = true;
    return page;
  };

  const runWorker = async () => {
    for (;;) {
      const page = await withGate(() => takePage());
      if (page == null) return;
      await onChunk(page.items);
      out.push(...page.items);
    }
  };

  const n = Math.max(1, concurrency | 0);
  await Promise.all(Array.from({ length: n }, () => runWorker()));
  return out;
}
