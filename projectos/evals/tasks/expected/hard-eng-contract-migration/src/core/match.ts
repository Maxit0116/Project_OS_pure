import type { AccountRef } from "../contracts/types.ts";

export function sameAccount(a: AccountRef, b: AccountRef): boolean {
  return a.accountId === b.accountId && a.realm === b.realm;
}

export function lookupKey(ref: AccountRef): string {
  return `${ref.accountId}|${ref.realm}`;
}
