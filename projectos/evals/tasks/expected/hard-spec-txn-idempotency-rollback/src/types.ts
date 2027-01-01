export type AccountId = string;
export type TransferId = string;

export type TransferRequest = {
  transferId: TransferId;
  from: AccountId;
  to: AccountId;
  amount: number;
};

export type TransferResult =
  | { ok: true; duplicate?: boolean }
  | { ok: false; error: string };
