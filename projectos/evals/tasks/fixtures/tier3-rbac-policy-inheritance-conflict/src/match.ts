/**
 * Match a resource pattern against a concrete resource.
 * Patterns: exact, `prefix:*`, `*:suffix`, or `*`.
 * BUG: only exact string equality — wildcards never match.
 */
export function matchResource(pattern: string, resource: string): boolean {
  return pattern === resource;
}

export function matchAction(pattern: string, action: string): boolean {
  if (pattern === "*") return true;
  return pattern === action;
}
