import { decodeCursor, encodeCursor } from "./cursor.ts";
import { seedItems } from "./data.ts";
import type { Item, PageRequest, PageResult } from "./types.ts";

function applyFilter(items: Item[], tag?: string): Item[] {
  if (!tag) return items;
  return items.filter((i) => i.tag === tag);
}

export function paginate(req: PageRequest): PageResult {
  if (req.limit <= 0) return { items: [], nextCursor: null };
  const filtered = applyFilter(seedItems(), req.tag);
  const afterId = decodeCursor(req.cursor);
  let start = 0;
  if (afterId) {
    const idx = filtered.findIndex((i) => i.id === afterId);
    start = idx === -1 ? filtered.length : idx + 1;
  }
  const items = filtered.slice(start, start + req.limit);
  const last = items[items.length - 1];
  const more = start + items.length < filtered.length;
  return { items, nextCursor: more && last ? encodeCursor(last.id) : null };
}
