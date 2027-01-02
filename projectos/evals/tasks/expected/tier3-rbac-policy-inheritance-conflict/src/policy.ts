import { matchAction, matchResource } from "./match.ts";
import { expandRoles } from "./roles.ts";
import type {
  Decision,
  PolicyRule,
  Role,
  RoleId,
} from "./types.ts";

/** Evaluate RBAC with explicit deny precedence over allow. */
export function evaluate(
  roles: ReadonlyMap<RoleId, Role>,
  rules: readonly PolicyRule[],
  subject: RoleId,
  action: string,
  resource: string,
): Decision {
  const considered = expandRoles(roles, subject);
  let deny: PolicyRule | null = null;
  let allow: PolicyRule | null = null;

  for (const roleId of considered) {
    for (const rule of rules) {
      if (rule.role !== roleId) continue;
      if (!matchAction(rule.action, action)) continue;
      if (!matchResource(rule.resource, resource)) continue;
      if (rule.effect === "deny" && !deny) deny = rule;
      if (rule.effect === "allow" && !allow) allow = rule;
    }
  }

  if (deny) {
    return {
      allowed: false,
      effect: "deny",
      matchedRule: deny,
      rolesConsidered: considered,
    };
  }
  if (allow) {
    return {
      allowed: true,
      effect: "allow",
      matchedRule: allow,
      rolesConsidered: considered,
    };
  }
  return {
    allowed: false,
    effect: "default-deny",
    matchedRule: null,
    rolesConsidered: considered,
  };
}
