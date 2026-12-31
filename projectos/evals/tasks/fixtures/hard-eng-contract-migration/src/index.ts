export type { AccountRef, WirePayload, WireV1, WireV2 } from "./contracts/types.ts";
export { deserializeWire, serializeWire } from "./contracts/serde.ts";
export { sameAccount, lookupKey } from "./core/match.ts";
export { adaptIncoming, adaptOutgoing } from "./adapter/wire.ts";
