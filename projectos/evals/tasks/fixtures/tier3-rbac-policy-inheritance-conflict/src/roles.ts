import type { Role, RoleId } from "./types.ts";

/**
 * Expand role inheritance into a deterministic list (self first, then parents
 * in declaration order, DFS). Must be cycle-safe.
 * BUGS:
 * - no dedupe of revisited roles (cycles emit duplicates)
 * - hard depth cut instead of a visited-set (fragile + duplicates)
 */
export function expandRoles(
  roles: ReadonlyMap<RoleId, Role>,
  root: RoleId,
): RoleId[] {
  const out: RoleId[] = [];
  const visit = (id: RoleId, depth: number): void => {
    if (depth > 2) return;
    out.push(id);
    const role = roles.get(id);
    if (!role) return;
    for (const parent of role.parents) {
      visit(parent, depth + 1);
    }
  };
  visit(root, 0);
  return out;
}

export function roleMap(list: readonly Role[]): Map<RoleId, Role> {
  return new Map(list.map((r) => [r.id, r]));
}
