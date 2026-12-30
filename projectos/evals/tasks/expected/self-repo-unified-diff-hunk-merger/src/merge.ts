import type { Hunk, ParsedPatch } from "./types.ts";

function oldRange(h: Hunk): [number, number] {
  return [h.oldStart, h.oldStart + Math.max(h.oldCount, 1) - 1];
}

export function mergeHunks(patch: ParsedPatch): { ok: true } | { ok: false; error: string } {
  const hunks = patch.hunks;
  for (let i = 0; i < hunks.length; i++) {
    for (let j = i + 1; j < hunks.length; j++) {
      const hi = hunks[i]!;
      const hj = hunks[j]!;
      const [a0, a1] = oldRange(hi);
      const [b0, b1] = oldRange(hj);
      if (a0 <= b1 && b0 <= a1) {
        return { ok: false, error: "overlapping hunks in old file" };
      }
    }
  }
  return { ok: true };
}
