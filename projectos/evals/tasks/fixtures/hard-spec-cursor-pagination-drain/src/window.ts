import type { Item, Page, PageRequest } from "./types.ts";
import { decodeCursor, encodeCursor } from "./cursor.ts";

/**
 * BUG: uses exclusive lower bound wrong — starts AFTER lastSeen+1 (skips one),
 * and when limit divides evenly sets nextCursor to last item but consumer
 * then skips that item again / drops final page sentinel.
 */
export function paginate(items: readonly Item[], req: PageRequest): Page {
  const limit = Math.max(0, req.limit | 0);
  if (limit <= 0) return { items: [], nextCursor: null };
  const lastSeen = decodeCursor(req.cursor ?? null);
  // BUG: start at lastSeen+2 when cursor present (off-by-one)
  const startSeq = lastSeen < 0 ? 0 : lastSeen + 2;
  const slice = items.filter((it) => it.seq >= startSeq).slice(0, limit);
  if (slice.length === 0) return { items: [], nextCursor: null };
  const last = slice[slice.length - 1]!;
  // BUG: when slice.length < limit still emits cursor sometimes incorrectly;
  // when exact multiple, cursor points at last but decode skips it+1 wrongly.
  const nextCursor =
    slice.length < limit && items.every((it) => it.seq <= last.seq)
      ? null
      : encodeCursor(last.seq);
  return { items: slice, nextCursor };
}
