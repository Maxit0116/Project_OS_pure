import { resolveSegments } from "./resolve.ts";
import type { JailResult } from "./types.ts";

export function resolveInJail(
  root: string,
  input: string,
  symlinks: Map<string, string>,
): JailResult {
  const path = resolveSegments(root, input, symlinks);
  return { ok: true, path };
}
