import { describeUser, type User } from "./user.ts";
import { defaultPlan } from "./plan.ts";

/** BUG: should live in money.ts; cycle via describeUser import. */
export function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function invoice(user: User): string {
  const plan = defaultPlan();
  // uses describeUser → re-enters billing through cycle
  return `${describeUser(user)} charge=${formatMoney(plan.priceCents)}`;
}
