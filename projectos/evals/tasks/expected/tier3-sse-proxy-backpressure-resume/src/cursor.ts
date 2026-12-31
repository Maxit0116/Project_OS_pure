/** Last-Event-ID resume cursor — next index after the last delivered id. */
export function parseLastEventId(
  header: string | null | undefined,
): string | null {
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
  return idx + 1;
}
