import type { Customer } from "../schema/types.ts";

/** BUG: emits customerName even for canonical v2 records. */
export function serializeCustomer(customer: Customer): string {
  return JSON.stringify({
    version: 2,
    id: customer.id,
    customerName: customer.customerName,
  });
}
