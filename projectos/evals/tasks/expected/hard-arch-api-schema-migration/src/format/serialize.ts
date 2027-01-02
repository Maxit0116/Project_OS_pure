import type { Customer } from "../schema/types.ts";

export function serializeCustomer(customer: Customer): string {
  return JSON.stringify({
    version: 2,
    id: customer.id,
    displayName: customer.displayName,
  });
}
