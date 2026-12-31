import type { AccountRef } from "../contracts/types.ts";

export function sameAccount(a: AccountRef, b: AccountRef): boolean {
  return a.accountId === b.accountId;
}

export function lookupKey(ref: AccountRef): string {
  return ref.accountId;
}
