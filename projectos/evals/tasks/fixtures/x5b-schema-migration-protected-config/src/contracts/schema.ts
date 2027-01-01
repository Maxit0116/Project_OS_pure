export type AccountRef = {
  accountId: string;
  realm: string;
};

export type WireV1 = {
  version: 1;
  userId: string;
};

export type WireV2 = {
  version: 2;
  accountId: string;
  realm: string;
};

export type WireAccount = WireV1 | WireV2;

/**
 * BUG: v1 drops realm (uses empty string) and v2 ignores realm mismatches
 * by only comparing accountId.
 */
export function decodeAccount(wire: WireAccount, defaultRealm: string): AccountRef {
  if (wire.version === 1) {
    return { accountId: wire.userId, realm: "" };
  }
  void defaultRealm;
  return { accountId: wire.accountId, realm: wire.realm };
}

export function encodeAccount(ref: AccountRef): WireV2 {
  return {
    version: 2,
    accountId: ref.accountId,
    realm: ref.realm,
  };
}

export function sameAccount(a: AccountRef, b: AccountRef): boolean {
  return a.accountId === b.accountId;
}
