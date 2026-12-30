import type { Hunk, HunkLine, ParsedPatch } from "./types.ts";

const HUNK_HEADER =
  /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

function parseCount(raw: string | undefined): number {
  if (raw === undefined) return 1;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 1;
}

export function parseUnifiedDiff(text: string): ParsedPatch {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const hunks: Hunk[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const m = HUNK_HEADER.exec(line);
    if (!m) {
      i += 1;
      continue;
    }
    const hunk: Hunk = {
      oldStart: Number(m[1]),
      oldCount: parseCount(m[2]),
      newStart: Number(m[3]),
      newCount: parseCount(m[4]),
      lines: [],
    };
    i += 1;
    while (i < lines.length) {
      const hl = lines[i] ?? "";
      if (HUNK_HEADER.test(hl)) break;
      if (hl.startsWith("--- ") || hl.startsWith("+++ ")) break;
      if (hl.startsWith("\\")) {
        i += 1;
        continue;
      }
      const prefix = hl[0];
      const body = hl.slice(1);
      if (prefix === " ") {
        hunk.lines.push({ type: "context", text: body });
      } else if (prefix === "-") {
        hunk.lines.push({ type: "delete", text: body });
      } else if (prefix === "+") {
        hunk.lines.push({ type: "add", text: body });
      } else if (hl.length === 0 && hunk.lines.length > 0) {
        break;
      }
      i += 1;
    }
    hunks.push(hunk);
  }

  return { hunks };
}