export type OrderStatus = "draft" | "placed" | "paid" | "cancelled";

export type Order = {
  id: string;
  status: OrderStatus;
  total: number;
};

export type Transition = {
  from: OrderStatus;
  to: OrderStatus;
};
