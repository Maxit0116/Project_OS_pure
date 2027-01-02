import type { OrderId, OrderPort, OrderRecord, UserId, UserPort } from "./types.ts";

/**
 * Order module depends only on the UserPort contract — never on the barrel.
 */
export function createOrderApi(getUsers: () => UserPort): OrderPort {
  const orders = new Map<OrderId, OrderRecord>();
  const acked = new Set<OrderId>();

  return {
    place(userId: UserId, totalCents: number): OrderRecord {
      const user = getUsers().get(userId);
      if (!user) throw new Error(`unknown user ${userId}`);
      if (!Number.isFinite(totalCents)) {
        throw new Error("totalCents must be a finite number");
      }
      const id = `o-${orders.size + 1}`;
      const record: OrderRecord = { id, userId, totalCents };
      orders.set(id, record);
      getUsers().attachOrder(record);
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
