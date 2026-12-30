import type { ParsedPatch } from "./types.ts";

export function mergeHunks(_patch: ParsedPatch): { ok: true } | { ok: false; error: string } {
  return { ok: true };
}
