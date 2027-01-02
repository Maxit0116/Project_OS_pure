/**
 * X5-C — Decide whether live RuntimeCheckOrchestrator should run for a
 * changed-path set. Pure library edits skip with zero overhead.
 */

const ENTRYPOINT_BASENAME_RE =
  /^(server|app|main|index|proxy|sse)(\.[a-z0-9._-]+)?$/iu;
const ENTRYPOINT_DIR_RE =
  /(^|\/)(routes|api|server|servers|sse|proxy|proxies|http|net|network)(\/|$)/iu;
const ENTRYPOINT_TOKEN_RE =
  /(^|\/|[-_.])(sse|proxy|server|routes?|http|stream)([-_.]|$)/iu;

export const DEFAULT_RUNTIME_ENTRYPOINT_PATTERNS = [
  "server.*",
  "app.*",
  "routes/*",
  "sse*",
  "proxy*",
] as const;

function normalizeRelPath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//u, "")
    .replace(/^\/+/u, "");
}

function basename(path: string): string {
  const parts = normalizeRelPath(path).split("/");
  return parts[parts.length - 1] ?? path;
}

/**
 * True when a changed path looks like a server / network / SSE / HTTP
 * entrypoint (or an explicitly configured pattern).
 */
export function isRuntimeEntrypointPath(
  path: string,
  explicitPatterns?: readonly string[],
): boolean {
  const rel = normalizeRelPath(path);
  if (!rel) return false;
  const base = basename(rel);

  if (ENTRYPOINT_BASENAME_RE.test(base)) return true;
  if (ENTRYPOINT_DIR_RE.test(rel)) return true;
  if (ENTRYPOINT_TOKEN_RE.test(rel)) return true;

  for (const pattern of explicitPatterns ?? []) {
    if (matchGlobish(rel, pattern) || matchGlobish(base, pattern)) {
      return true;
    }
  }
  return false;
}

/**
 * Minimal glob: `*` → any chars except `/`, `**` → any chars including `/`.
 * Anchored to the full relative path (case-insensitive).
 */
export function matchGlobish(path: string, pattern: string): boolean {
  const rel = normalizeRelPath(path).toLowerCase();
  const pat = pattern.trim().toLowerCase().replace(/\\/g, "/");
  if (!pat) return false;
  if (pat === "**" || pat === "*") return true;

  // Escape regex specials except our glob tokens.
  const escaped = pat
    .replace(/[.+^${}()|[\]\\]/gu, "\\$&")
    .replace(/\*\*/gu, "{{GLOBSTAR}}")
    .replace(/\*/gu, "[^/]*")
    .replace(/\{\{GLOBSTAR\}\}/gu, ".*");
  return new RegExp(`^${escaped}$`, "u").test(rel);
}

export function selectRuntimeEntrypointPaths(
  changedPaths: readonly string[],
  explicitPatterns?: readonly string[],
): string[] {
  const hits: string[] = [];
  const seen = new Set<string>();
  for (const path of changedPaths) {
    const rel = normalizeRelPath(path);
    if (!rel || seen.has(rel)) continue;
    if (isRuntimeEntrypointPath(rel, explicitPatterns)) {
      seen.add(rel);
      hits.push(rel);
    }
  }
  return hits;
}

export function shouldVerifyRuntimeForChanges(
  changedPaths: readonly string[],
  options?: {
    force?: boolean;
    explicitPatterns?: readonly string[];
  },
): { applicable: boolean; matchedPaths: string[]; reason: string } {
  if (options?.force === true) {
    return {
      applicable: true,
      matchedPaths: changedPaths.map(normalizeRelPath).filter(Boolean),
      reason: "forced",
    };
  }
  const matchedPaths = selectRuntimeEntrypointPaths(
    changedPaths,
    options?.explicitPatterns,
  );
  if (matchedPaths.length === 0) {
    return {
      applicable: false,
      matchedPaths: [],
      reason: "no_runtime_entrypoint_match",
    };
  }
  return {
    applicable: true,
    matchedPaths,
    reason: "runtime_entrypoint_match",
  };
}
