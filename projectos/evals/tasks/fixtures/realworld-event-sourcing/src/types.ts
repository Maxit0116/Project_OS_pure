export type OrderStatus = "draft" | "placed" | "paid" | "cancelled";

export type OrderEvent =
  | { type: "created"; id: string; at: number }
  | { type: "placed"; id: string; at: number }
  | { type: "paid"; id: string; at: number; amount: number }
  | { type: "cancelled"; id: string; at: number; reason: string };

export type OrderState = {
  id: string;
  status: OrderStatus;
  amount: number | null;
  version: number;
  seenEventKeys: Set<string>;
};
