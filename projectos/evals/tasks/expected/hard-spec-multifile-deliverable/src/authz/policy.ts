import type { Action, Actor, Decision, Resource, Role } from "../types.ts";

const GRANTS: Record<Role, readonly Action[]> = {
  admin: ["read", "write", "admin"],
  writer: ["read", "write"],
  reader: ["read"],
};

export function authorize(actor: Actor, action: Action, _resource: Resource): Decision {
  void _resource;
  const grants = GRANTS[actor.role];
  if (!grants.includes(action)) return { ok: false, reason: "deny" };
  return { ok: true };
}

export function grantsFor(role: Role): readonly Action[] {
  return GRANTS[role];
}
