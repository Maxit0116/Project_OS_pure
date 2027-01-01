import type { WireCustomer } from "./types.ts";

export function validateWire(wire: WireCustomer): string | null {
  if (!wire || typeof wire !== "object") return "not an object";
  if (wire.version !== 1 && wire.version !== 2) return "bad version";
  if (!wire.id) return "missing id";
  if (wire.version === 1 && !wire.customerName) return "missing customerName";
  if (wire.version === 2 && !wire.displayName) return "missing displayName";
  return null;
}
