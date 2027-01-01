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
  // BUG: still emits v1 for "compat".
  return { version: 1, userId: ref.accountId };
}

export function lookup(
  rows: AccountRef[],
  needle: AccountRef,
): AccountRef | undefined {
  return rows.find((row) => sameAccount(row, needle));
}

export { encodeAccount };
