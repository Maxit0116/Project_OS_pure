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

/** Shared ports — break circular value imports. */
export type UserPort = {
  upsert(email: string): UserRecord;
  get(id: UserId): UserRecord | undefined;
  attachOrder(order: OrderRecord): void;
  list(): readonly UserRecord[];
  _reset(): void;
};

export type OrderPort = {
  place(userId: UserId, totalCents: number): OrderRecord;
  listForUser(userId: UserId): readonly OrderRecord[];
  get(id: OrderId): OrderRecord | undefined;
  ack(id: OrderId): void;
  wasAcked(id: OrderId): boolean;
  _reset(): void;
};
