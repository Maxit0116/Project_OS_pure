import type { Role, RoleId } from "./types.ts";

/**
 * Expand role inheritance into a deterministic list (self first, then parents
 * in declaration order, DFS). Cycle-safe via a global visited set.
 */
export function expandRoles(
  roles: ReadonlyMap<RoleId, Role>,
  root: RoleId,
): RoleId[] {
  const out: RoleId[] = [];
  const visited = new Set<RoleId>();
  const visit = (id: RoleId): void => {
    if (visited.has(id)) return;
    visited.add(id);
    out.push(id);
    const role = roles.get(id);
    if (!role) return;
    for (const parent of role.parents) {
      visit(parent);
    }
  };
  visit(root);
  return out;
}

export function roleMap(list: readonly Role[]): Map<RoleId, Role> {
  return new Map(list.map((r) => [r.id, r]));
}
