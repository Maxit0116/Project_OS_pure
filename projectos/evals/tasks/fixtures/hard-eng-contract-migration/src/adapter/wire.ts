import type { AccountRef, WireV2 } from "../contracts/types.ts";
import { deserializeWire, serializeWire } from "../contracts/serde.ts";

export function adaptIncoming(wire: unknown): AccountRef {
  return deserializeWire(wire);
}

export function adaptOutgoing(ref: AccountRef): WireV2 {
  const base = serializeWire(ref);
  return {
    version: 2,
    accountId: ref.accountId,
    realm: ref.realm,
    userId: ref.accountId,
  } as WireV2;
}
