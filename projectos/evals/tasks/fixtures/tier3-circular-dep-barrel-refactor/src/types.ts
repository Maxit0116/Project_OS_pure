export type UserId = string;
export type OrderId = string;

export type UserRecord = {
  id: UserId;
  email: string;
  orderCount: number;
};

export type OrderRecord = {
  id: OrderId;
  userId: UserId;
  totalCents: number;
};
