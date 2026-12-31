import type { AccountRef, WireV2 } from "../contracts/types.ts";
import { deserializeWire, serializeWire } from "../contracts/serde.ts";

export function adaptIncoming(wire: unknown): AccountRef {
  return deserializeWire(wire);
}

export function adaptOutgoing(ref: AccountRef): WireV2 {
  return serializeWire(ref);
}
