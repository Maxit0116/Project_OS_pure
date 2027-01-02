/** BUG: exclusive decode treats cursor as "skip through id" incorrectly. */
export function encodeCursor(seq: number): string {
  return `s:${seq}`;
}

export function decodeCursor(cursor: string | null | undefined): number {
  if (cursor == null || cursor === "") return -1;
  const m = /^s:(\d+)$/.exec(cursor);
  if (!m) return -1;
  return Number(m[1]);
}
