import type { Hunk } from "./types.ts";

function oldSequence(hunk: Hunk): string[] {
  const out: string[] = [];
  for (const line of hunk.lines) {
    if (line.type === "context" || line.type === "delete") {
      out.push(line.text);
    }
  }
  return out;
}

/** BUG: exact match at startHint only; fuzz parameter ignored. */
export function findHunkPosition(
  fileLines: string[],
  hunk: Hunk,
  startHint: number,
  _fuzz: number,
): number | null {
  const seq = oldSequence(hunk);
  if (seq.length === 0) return Math.max(0, Math.min(startHint, fileLines.length));

  const at = startHint;
  if (at < 0 || at + seq.length > fileLines.length) return null;
  for (let j = 0; j < seq.length; j++) {
    if (fileLines[at + j] !== seq[j]) return null;
  }
  return at;
}