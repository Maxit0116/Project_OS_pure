import { normalizePosix } from "./normalize.ts";
import { isInsideJail, resolveSegments } from "./resolve.ts";
import type { JailResult } from "./types.ts";

export function resolveInJail(
  root: string,
  input: string,
  symlinks: Map<string, string>,
): JailResult {
  const rootNorm = normalizePosix(root);
  const rel = input.startsWith("/") ? input.slice(1) : input;
  const resolved = resolveSegments(rootNorm, rel, symlinks);
  if (!isInsideJail(rootNorm, resolved)) {
    return { ok: false, error: "path escapes jail" };
  }
  return { ok: true, path: resolved };
}
