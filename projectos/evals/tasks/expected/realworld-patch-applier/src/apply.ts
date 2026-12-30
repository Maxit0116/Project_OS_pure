import { findHunkPosition } from "./match.ts";
import type { ApplyResult, Hunk, ParsedPatch } from "./types.ts";

function applyHunkAt(lines: string[], hunk: Hunk, at: number): string[] {
  const before = lines.slice(0, at);
  const after: string[] = [];
  let cursor = at;
  for (const hl of hunk.lines) {
    if (hl.type === "context") {
      after.push(hl.text);
      cursor += 1;
    } else if (hl.type === "delete") {
      cursor += 1;
    } else {
      after.push(hl.text);
    }
  }
  const rest = lines.slice(cursor);
  return [...before, ...after, ...rest];
}

function lineDelta(hunk: Hunk): number {
  let oldLines = 0;
  let newLines = 0;
  for (const hl of hunk.lines) {
    if (hl.type === "context") {
      oldLines += 1;
      newLines += 1;
    } else if (hl.type === "delete") {
      oldLines += 1;
    } else {
      newLines += 1;
    }
  }
  return newLines - oldLines;
}

export function applyPatch(
  original: string,
  patch: ParsedPatch,
  opts?: { fuzz?: number },
): ApplyResult {
  const fuzz = opts?.fuzz ?? 2;
  let lines = original.replace(/\r\n/g, "\n").split("\n");
  if (original.endsWith("\n") && lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  let drift = 0;

  for (let hi = 0; hi < patch.hunks.length; hi++) {
    const hunk = patch.hunks[hi];
    if (!hunk) continue;
    const hint = hunk.oldStart - 1 + drift;
    const at = findHunkPosition(lines, hunk, hint, fuzz);
    if (at === null) {
      return {
        ok: false,
        error: `hunk ${hi + 1}: context does not match at expected line ${hunk.oldStart}`,
      };
    }
    lines = applyHunkAt(lines, hunk, at);
    drift += lineDelta(hunk);
  }

  let text = lines.join("\n");
  if (original.endsWith("\n")) text += "\n";
  return { ok: true, text };
}