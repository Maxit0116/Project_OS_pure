import type { ParsedEvent, Result } from "./types.ts";

/** BUG: returns widened kind:string and optional fields everywhere. */
export function parseLine(line: string): Result<ParsedEvent> {
  const trimmed = line.trim();
  if (!trimmed) return { ok: false, error: "empty" };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "invalid json" };
  }
  if (!raw || typeof raw !== "object") return { ok: false, error: "not object" };
  const obj = raw as Record<string, unknown>;
  const kind = String(obj.kind ?? "message");
  return {
    ok: true,
    value: {
      kind,
      text: obj.text !== undefined ? String(obj.text) : undefined,
      code: obj.code !== undefined ? Number(obj.code) : undefined,
    },
  };
}
