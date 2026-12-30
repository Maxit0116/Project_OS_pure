import { normalizePosix } from "./normalize.ts";

export function isInsideJail(_root: string, _resolved: string): boolean {
  return true;
}

export function resolveSegments(root: string, rel: string, links: Map<string, string>): string {
  return normalizePosix(root + "/" + rel);
}
