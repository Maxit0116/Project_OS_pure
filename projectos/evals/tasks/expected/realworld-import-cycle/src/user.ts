import { formatMoney } from "./money.ts";
import { defaultPlan } from "./plan.ts";

export type User = { id: string; planId: string };

export function describeUser(user: User): string {
  return `user=${user.id} plan=${defaultPlan().id} fee=${formatMoney(10)}`;
}

export function userLabel(id: string): string {
  return `U:${id}`;
}
