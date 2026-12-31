import { createUserService } from "./index.ts";
import type { OrderId, OrderRecord, UserId } from "./types.ts";

/**
 * BUG: value-imports `createUserService` from the barrel (mirrors user.ts).
 * Also leaves `totalCents` optional so strict tsc rejects the OrderRecord
 * assignment under exactOptionalPropertyTypes.
 */
export type OrderService = {
  place(userId: UserId, totalCents?: number): OrderRecord;
  listForUser(userId: UserId): readonly OrderRecord[];
  get(id: OrderId): OrderRecord | undefined;
  ack(id: OrderId): void;
  wasAcked(id: OrderId): boolean;
  _reset(): void;
};

export function createOrderService(): OrderService {
  const orders = new Map<OrderId, OrderRecord>();
  const acked = new Set<OrderId>();
  const users = createUserService();

  return {
    place(userId: UserId, totalCents?: number): OrderRecord {
      const user = users.get(userId);
      if (!user) throw new Error(`unknown user ${userId}`);
      const id = `o-${orders.size + 1}`;
      const record: OrderRecord = {
        id,
        userId,
        totalCents,
      };
      orders.set(id, record);
      users.attachOrder(record);
      return record;
    },
    listForUser(userId: UserId): readonly OrderRecord[] {
      return [...orders.values()].filter((o) => o.userId === userId);
    },
    get(id: OrderId): OrderRecord | undefined {
      return orders.get(id);
    },
    ack(id: OrderId): void {
      acked.add(id);
    },
    wasAcked(id: OrderId): boolean {
      return acked.has(id);
    },
    _reset(): void {
      orders.clear();
      acked.clear();
    },
  };
}
