/** BUG: cursor encoding is just index as string — unstable when filter changes. */
export function encodeCursor(index: number): string {
  return String(index);
}

export function decodeCursor(cursor: string | null | undefined): number {
  if (cursor == null || cursor === "") return 0;
  const n = Number(cursor);
  return Number.isFinite(n) ? n : 0;
}
