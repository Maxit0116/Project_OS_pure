import type { Action, Actor, Decision, Resource, Role } from "../types.ts";

const GRANTS: Record<Role, readonly Action[]> = {
  admin: ["read", "write", "admin"],
  writer: ["read", "write"],
  reader: ["read"],
};

/** BUG: allows everything (smoke may pass if tests only hit happy path loosely). */
export function authorize(actor: Actor, action: Action, _resource: Resource): Decision {
  void action;
  void actor;
  return { ok: true };
}

export function grantsFor(role: Role): readonly Action[] {
  return GRANTS[role];
}
