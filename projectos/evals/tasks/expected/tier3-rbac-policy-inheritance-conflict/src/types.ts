export type RoleId = string;
export type Action = string;
export type Resource = string;

export type Role = {
  id: RoleId;
  parents: readonly RoleId[];
};

export type Effect = "allow" | "deny";

export type PolicyRule = {
  role: RoleId;
  action: Action;
  /** Resource pattern; supports `*` wildcards (e.g. `docs:*`, `*:read`). */
  resource: Resource;
  effect: Effect;
};

export type Decision = {
  allowed: boolean;
  effect: Effect | "default-deny";
  matchedRule: PolicyRule | null;
  rolesConsidered: RoleId[];
};

export type AuditEntry = {
  subject: RoleId;
  action: Action;
  resource: Resource;
  allowed: boolean;
  effect: Decision["effect"];
  rolesConsidered: RoleId[];
  reason: string;
};
