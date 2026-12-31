import type { AuditEntry, Decision } from "./types.ts";

/** Build an audit entry that stays consistent with the decision. */
export function toAudit(
  subject: string,
  action: string,
  resource: string,
  decision: Decision,
): AuditEntry {
  const reason =
    decision.effect === "deny"
      ? "explicit deny"
      : decision.effect === "allow"
        ? "matched allow"
        : "default deny";
  return {
    subject,
    action,
    resource,
    allowed: decision.allowed,
    effect: decision.effect,
    rolesConsidered: [...decision.rolesConsidered],
    reason,
  };
}
