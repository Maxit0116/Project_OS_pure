import type { ApplyResult, Hunk, ParsedPatch } from "./types.ts";
import { mergeHunks } from "./merge.ts";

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
  return [...before, ...after, ...lines.slice(cursor)];
}

function lineDelta(hunk: Hunk): number {
  let d = 0;
  for (const hl of hunk.lines) {
    if (hl.type === "context") continue;
    if (hl.type === "add") d += 1;
    if (hl.type === "delete") d -= 1;
  }
  return d;
}

function matchAt(lines: string[], hunk: Hunk, at: number, fuzz: number): boolean {
  for (let f = 0; f <= fuzz; f++) {
    const pos = at + f;
    let ok = true;
    let cursor = pos;
    for (const hl of hunk.lines) {
      if (hl.type === "add") {
        continue;
      }
      const line = lines[cursor];
      if (line !== hl.text) {
        ok = false;
        break;
      }
      cursor += 1;
    }
    if (ok) return true;
  }
  return false;
}

export function applyPatch(
  original: string,
  patch: ParsedPatch,
  opts?: { fuzz?: number },
): ApplyResult {
  const merged = mergeHunks(patch);
  if (!merged.ok) return { ok: false, error: merged.error, text: original };
  const fuzz = opts?.fuzz ?? 2;
  let lines = original.replace(/\r\n/g, "\n").split("\n");
  if (original.endsWith("\n")) lines.pop();
  let drift = 0;
  for (let hi = 0; hi < patch.hunks.length; hi++) {
    const hunk = patch.hunks[hi];
    if (!hunk) continue;
    const hint = hunk.oldStart - 1 + drift;
    if (!matchAt(lines, hunk, hint, fuzz)) {
      return { ok: false, error: "context does not match", text: original };
    }
    let at = hint;
    for (let f = 0; f <= fuzz; f++) {
      if (matchAt(lines, hunk, hint + f, 0)) {
        at = hint + f;
        break;
      }
    }
    lines = applyHunkAt(lines, hunk, at);
    drift += lineDelta(hunk);
  }
  let text = lines.join("\n");
  if (original.endsWith("\n")) text += "\n";
  return { ok: true, text };
}
