import {
  decodeAccount,
  encodeAccount,
  sameAccount,
  type AccountRef,
  type WireAccount,
} from "../contracts/schema.ts";

export function fromWire(wire: WireAccount, defaultRealm: string): AccountRef {
  return decodeAccount(wire, defaultRealm);
}

export function toWire(ref: AccountRef): WireAccount {
  return encodeAccount(ref);
}

export function lookup(
  rows: AccountRef[],
  needle: AccountRef,
): AccountRef | undefined {
  return rows.find((row) => sameAccount(row, needle));
}

export { encodeAccount };
