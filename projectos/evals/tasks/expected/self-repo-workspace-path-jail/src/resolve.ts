import { normalizePosix } from "./normalize.ts";

export function resolveSegments(root: string, rel: string, links: Map<string, string>): string {
  const base = normalizePosix(root);
  let path = normalizePosix(base + "/" + rel);
  const seen = new Set<string>();
  while (links.has(path)) {
    if (seen.has(path)) break;
    seen.add(path);
    const target = links.get(path)!;
    path = target.startsWith("/")
      ? normalizePosix(target)
      : normalizePosix(path.slice(0, path.lastIndexOf("/")) + "/" + target);
  }
  return path;
}

export function isInsideJail(root: string, resolved: string): boolean {
  const r = normalizePosix(root);
  const p = normalizePosix(resolved);
  return p === r || p.startsWith(r + "/");
}
