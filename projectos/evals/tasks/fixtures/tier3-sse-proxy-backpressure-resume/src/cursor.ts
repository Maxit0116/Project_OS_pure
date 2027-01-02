/**
 * Last-Event-ID resume cursor.
 * BUG: off-by-one — treats the last delivered id as exclusive skip incorrectly
 * (either re-sends it or skips the next event).
 */
export function parseLastEventId(header: string | null | undefined): string | null {
  if (header == null) return null;
  const trimmed = header.trim();
  return trimmed === "" ? null : trimmed;
}

export function indexAfterCursor(
  ids: readonly string[],
  lastEventId: string | null,
): number {
  if (lastEventId == null) return 0;
  const idx = ids.indexOf(lastEventId);
  if (idx < 0) return 0;
  // BUG: off-by-one — skips the event *after* the cursor as well
  return idx + 2;
}
