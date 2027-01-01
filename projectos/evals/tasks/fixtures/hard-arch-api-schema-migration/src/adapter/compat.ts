import type { Customer, CustomerV1, CustomerV2, WireCustomer } from "../schema/types.ts";
import { migrateToV2 } from "../schema/migrate.ts";

/** BUG: passthrough without adapting field names. */
export function adaptIncoming(wire: WireCustomer): Customer {
  return migrateToV2(wire);
}

export function adaptOutgoing(customer: Customer): CustomerV2 {
  return {
    version: 2,
    id: customer.id,
    displayName: customer.customerName,
  };
}

export function toV1Compat(customer: Customer): CustomerV1 {
  return {
    version: 1,
    id: customer.id,
    customerName: customer.customerName,
  };
}
