import type { Customer, WireCustomer } from "./types.ts";

export function migrateToV2(wire: WireCustomer): Customer {
  if (wire.version === 2) {
    return {
      version: 2,
      id: wire.id,
      displayName: wire.displayName,
    };
  }
  return {
    version: 2,
    id: wire.id,
    displayName: wire.customerName,
  };
}
