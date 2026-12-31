export interface Account {
  id: string;
  balance: number;
}

export interface TransferRequest {
  id: string;
  from: string;
  to: string;
  amount: number;
}

export interface TransferResult {
  ok: boolean;
  reason?: string;
}
