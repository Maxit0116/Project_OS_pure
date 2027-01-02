import type { Backend, EventRecord, RecoveredState } from "./types.ts";
import { reduceEvent } from "./reduce.ts";

export function parseValidLines(raw: string): { events: EventRecord[]; cursor: number } {
  const events: EventRecord[] = [];
  let cursor = 0;
  const lines = raw.split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as EventRecord | { kind: string; cursor: number; values: Record<string, string> };
      if ("kind" in parsed && parsed.kind === "snapshot") {
        cursor = parsed.cursor;
        continue;
      }
      const ev = parsed as EventRecord;
      if (typeof ev.seq === "number") {
        events.push(ev);
        cursor = Math.max(cursor, ev.seq);
      }
    } catch {
      break;
    }
  }
  return { events, cursor };
}

export function recoverState(backend: Backend): RecoveredState {
  const raw = backend.read();
  let values: Record<string, string> = {};
  let cursor = 0;
  const lines = raw.split("\n");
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
  return { cursor, values };
}
