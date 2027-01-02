export type AccountRef = { accountId: string; realm: string };

export type WireV1 = { version: 1; userId: string };

export type WireV2 = { version: 2; accountId: string; realm: string };

export type WirePayload = WireV1 | WireV2;
