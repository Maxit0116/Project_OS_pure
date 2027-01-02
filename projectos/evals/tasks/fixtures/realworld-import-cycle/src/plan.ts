import { userLabel } from "./user.ts";

export type Plan = { id: string; priceCents: number };

export function defaultPlan(): Plan {
  return { id: "basic", priceCents: 999 };
}

/** BUG: depends on user.ts creating a cycle via billing/user. */
export function planLabel(plan: Plan): string {
  return `${userLabel("sys")}/${plan.id}`;
}
