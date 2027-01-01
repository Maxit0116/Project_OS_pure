import type { Item, Page, PageRequest } from "./types.ts";
import { decodeCursor, encodeCursor } from "./cursor.ts";

export function paginate(items: readonly Item[], req: PageRequest): Page {
  const limit = Math.max(0, req.limit | 0);
  if (limit <= 0) return { items: [], nextCursor: null };
  const lastSeen = decodeCursor(req.cursor ?? null);
  const startSeq = lastSeen == null ? Number.NEGATIVE_INFINITY : lastSeen + 1;
  const remaining = items.filter((it) => it.seq >= startSeq);
  const slice = remaining.slice(0, limit);
  if (slice.length === 0) return { items: [], nextCursor: null };
  const last = slice[slice.length - 1]!;
  const exhausted = slice.length < limit || remaining.length <= limit;
  return {
    items: slice,
    nextCursor: exhausted ? null : encodeCursor(last.seq),
  };
}
