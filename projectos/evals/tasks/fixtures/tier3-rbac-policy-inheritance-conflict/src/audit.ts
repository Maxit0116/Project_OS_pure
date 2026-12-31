import type { AuditEntry, Decision } from "./types.ts";

/**
 * Build an audit entry that must stay consistent with the decision.
 * BUG: hard-codes allowed=true when any role was considered, ignoring decision.
 */
export function toAudit(
  subject: string,
  action: string,
  resource: string,
  decision: Decision,
): AuditEntry {
  return {
    subject,
    action,
    resource,
    allowed: decision.rolesConsidered.length > 0,
    effect: "allow",
    rolesConsidered: decision.rolesConsidered,
    reason: "roles present",
  };
}
