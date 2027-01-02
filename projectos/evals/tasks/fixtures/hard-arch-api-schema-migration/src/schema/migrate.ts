import type { Customer, WireCustomer } from "./types.ts";

/** BUG: ignores v1 payloads / does not rename customerName → displayName. */
export function migrateToV2(wire: WireCustomer): Customer {
  if (wire.version === 2) {
    return {
      version: 1,
      id: wire.id,
      customerName: (wire as { displayName?: string }).displayName ?? "",
    };
  }
  return {
    version: 1,
    id: wire.id,
    customerName: wire.customerName,
  };
}
