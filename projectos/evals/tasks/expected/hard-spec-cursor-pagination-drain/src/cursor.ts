export function encodeCursor(seq: number): string {
  return `s:${seq}`;
}

/** Cursor means "last seen seq"; next page starts at seq+1. */
export function decodeCursor(cursor: string | null | undefined): number | null {
  if (cursor == null || cursor === "") return null;
  const m = /^s:(\d+)$/.exec(cursor);
  if (!m) return null;
  return Number(m[1]);
}
