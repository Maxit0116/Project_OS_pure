import { formatMoney } from "./billing.ts";
import { defaultPlan } from "./plan.ts";

export type User = { id: string; planId: string };

export function describeUser(user: User): string {
  // BUG: pulls billing which imports user → cycle; also uses wrong helper name
  return `user=${user.id} plan=${defaultPlan().id} fee=${formatMoney(10)}`;
}

export function userLabel(id: string): string {
  return `U:${id}`;
}
