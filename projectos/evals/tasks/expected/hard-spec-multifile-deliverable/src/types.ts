export type Role = "admin" | "reader" | "writer";
export type Action = "read" | "write" | "admin";
export type Decision = { ok: true } | { ok: false; reason: "deny" | "rate_limited" };
export type Actor = { id: string; role: Role };
export type Resource = { type: string; id: string };
export type Request = { actor: Actor; action: Action; resource: Resource };
export type AuditEvent = {
  at: number;
  actorId: string;
  action: Action;
  resourceType: string;
  resourceId: string;
  outcome: "allow" | "deny" | "rate_limited";
};
export type MetricsSnapshot = {
  allow: number;
  deny: number;
  rate_limited: number;
};
