import type { Backend, EventRecord } from "./types.ts";
import { reduceEvent } from "./reduce.ts";

export function compactLog(backend: Backend): void {
  let values: Record<string, string> = {};
  let cursor = 0;
  const lines = backend.read().split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as EventRecord | { kind: string; cursor: number; values: Record<string, string> };
      if ("kind" in parsed && parsed.kind === "snapshot") {
        values = { ...parsed.values };
        cursor = parsed.cursor;
        continue;
      }
      const ev = parsed as EventRecord;
      values = reduceEvent(values, ev);
      cursor = Math.max(cursor, ev.seq);
    } catch {
      break;
    }
  }
  const snapshot = { kind: "snapshot", cursor, values };
  backend.replace(JSON.stringify(snapshot) + "\n");
}
