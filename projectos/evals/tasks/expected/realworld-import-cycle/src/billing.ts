import { describeUser, type User } from "./user.ts";
import { defaultPlan } from "./plan.ts";
import { formatMoney } from "./money.ts";

export { formatMoney };

export function invoice(user: User): string {
  const plan = defaultPlan();
  return `${describeUser(user)} charge=${formatMoney(plan.priceCents)}`;
}
