export type Row = { id: string; value: number };

export type BatchOp =
  | { type: "put"; id: string; value: number }
  | { type: "delete"; id: string };

export type BatchResult = {
  ok: boolean;
  applied: number;
  reason?: string;
};
