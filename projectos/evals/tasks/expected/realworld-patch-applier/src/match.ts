import type { Hunk } from "./types.ts";

/** Lines from the hunk that must appear in the source (context and deletions). */
function oldSequence(hunk: Hunk): string[] {
  const out: string[] = [];
  for (const line of hunk.lines) {
    if (line.type === "context" || line.type === "delete") {
      out.push(line.text);
    }
  }
  return out;
}

function sequencesMatch(
  fileLines: string[],
  at: number,
  seq: string[],
): boolean {
  if (at < 0 || at + seq.length > fileLines.length) return false;
  for (let j = 0; j < seq.length; j++) {
    if (fileLines[at + j] !== seq[j]) return false;
  }
  return true;
}

/**
 * Find index in fileLines where hunk old content matches, near startHint (0-based).
 * Tries exact position first, then ±fuzz line offsets.
 */
export function findHunkPosition(
  fileLines: string[],
  hunk: Hunk,
  startHint: number,
  fuzz: number,
): number | null {
  const seq = oldSequence(hunk);
  if (seq.length === 0) {
    const idx = Math.max(0, Math.min(startHint, fileLines.length));
    return idx;
  }

  for (let delta = 0; delta <= fuzz; delta++) {
    const offsets =
      delta === 0 ? [0] : [-delta, delta];
    for (const off of offsets) {
      const at = startHint + off;
      if (sequencesMatch(fileLines, at, seq)) return at;
    }
  }
  return null;
}