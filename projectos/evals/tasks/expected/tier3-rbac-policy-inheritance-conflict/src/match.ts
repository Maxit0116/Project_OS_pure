/**
 * Match a resource pattern against a concrete resource.
 * Patterns: exact, `prefix:*`, `*:suffix`, or `*`.
 */
export function matchResource(pattern: string, resource: string): boolean {
  if (pattern === "*") return true;
  if (pattern === resource) return true;
  if (pattern.endsWith(":*")) {
    const prefix = pattern.slice(0, -1); // keep trailing ':'
    return resource.startsWith(prefix);
  }
  if (pattern.startsWith("*:")) {
    const suffix = pattern.slice(1); // keep leading ':'
    return resource.endsWith(suffix);
  }
  return false;
}

export function matchAction(pattern: string, action: string): boolean {
  if (pattern === "*") return true;
  return pattern === action;
}
