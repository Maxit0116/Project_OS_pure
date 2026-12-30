import { decodeCursor, encodeCursor } from "./cursor.ts";
import { seedItems } from "./data.ts";
import type { PageRequest, PageResult } from "./types.ts";

/**
 * BUGS (turn 1): ignores tag filter; off-by-one on limit; nextCursor always null.
 * Turn 2 expects cursor stability across inserts + edge cases.
 */
export function paginate(req: PageRequest): PageResult {
  const items = seedItems();
  const start = decodeCursor(req.cursor);
  // BUG: uses < limit incorrectly by slicing wrong, ignores tag
  const slice = items.slice(start, start + Math.max(0, req.limit - 1));
  return { items: slice, nextCursor: null };
}
