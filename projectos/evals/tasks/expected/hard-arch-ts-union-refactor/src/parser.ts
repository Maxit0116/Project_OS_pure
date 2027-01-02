import type { ParsedEvent, Result } from "./types.ts";
import { err, ok } from "./types.ts";

export function parseLine(line: string): Result<ParsedEvent> {
  const trimmed = line.trim();
  if (!trimmed) return err("empty");
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return err("invalid json");
  }
  if (!raw || typeof raw !== "object") return err("not object");
  const obj = raw as Record<string, unknown>;
  const kind = obj.kind;
  if (kind === "ping") return ok({ kind: "ping" });
  if (kind === "message") {
    if (typeof obj.text !== "string") return err("message needs text");
    return ok({ kind: "message", text: obj.text });
  }
  if (kind === "error") {
    if (typeof obj.code !== "number") return err("error needs code");
    if (typeof obj.text !== "string") return err("error needs text");
    return ok({ kind: "error", code: obj.code, text: obj.text });
  }
  return err("unknown kind");
}
