export interface Event {
  seq: number;
  type: "credit" | "debit" | "set";
  account: string;
  amount: number;
}

export interface Snapshot {
  seq: number;
  balances: Record<string, number>;
}

export interface Store {
  events: Event[];
  snapshot: Snapshot | null;
}
