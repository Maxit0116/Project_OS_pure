import type { AccountRef, WirePayload, WireV1, WireV2 } from "./types.ts";

const DEFAULT_REALM = "default";

export function deserializeWire(raw: unknown): AccountRef {
  const w = raw as WirePayload;
  if (w.version === 2) {
    return { accountId: w.accountId, realm: w.realm };
  }
  const v1 = w as WireV1;
  return { accountId: v1.userId, realm: DEFAULT_REALM };
}

export function serializeWire(ref: AccountRef): WireV2 {
  return { version: 2, accountId: ref.accountId, realm: ref.realm };
}
