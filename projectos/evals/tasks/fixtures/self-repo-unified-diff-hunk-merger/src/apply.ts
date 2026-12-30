import type { ApplyResult, ParsedPatch } from "./types.ts";

export function applyPatch(original: string, _patch: ParsedPatch): ApplyResult {
  return { ok: false, error: "not implemented", text: "" };
}
