import type { ParsedPatch } from "./types.ts";

export function parseUnifiedDiff(_text: string): ParsedPatch {
  return { hunks: [] };
}
