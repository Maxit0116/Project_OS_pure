import { matchAction, matchResource } from "./match.ts";
import { expandRoles } from "./roles.ts";
import type {
  Decision,
  PolicyRule,
  Role,
  RoleId,
} from "./types.ts";

/**
 * Evaluate RBAC with explicit deny precedence over allow.
 * BUG: first matching allow wins even when a deny also matches.
 */
export function evaluate(
  roles: ReadonlyMap<RoleId, Role>,
  rules: readonly PolicyRule[],
  subject: RoleId,
  action: string,
  resource: string,
): Decision {
  const considered = expandRoles(roles, subject);
  let allow: PolicyRule | null = null;

  for (const roleId of considered) {
    for (const rule of rules) {
      if (rule.role !== roleId) continue;
      if (!matchAction(rule.action, action)) continue;
      if (!matchResource(rule.resource, resource)) continue;
      if (rule.effect === "allow" && !allow) {
        allow = rule;
      }
      // BUG: ignore deny effects
    }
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
