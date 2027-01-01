import type { WireCustomer } from "./types.ts";

/** BUG: rejects valid v2 payloads that only have displayName. */
export function validateWire(wire: WireCustomer): string | null {
  if (!wire || typeof wire !== "object") return "not an object";
  if (wire.version !== 1 && wire.version !== 2) return "bad version";
  if (!wire.id) return "missing id";
  if (wire.version === 1 && !wire.customerName) return "missing customerName";
  if (wire.version === 2 && !(wire as { customerName?: string }).customerName) {
    return "missing customerName";
  }
  return null;
}
