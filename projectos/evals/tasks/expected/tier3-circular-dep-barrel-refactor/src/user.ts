import type { OrderPort, OrderRecord, UserId, UserPort, UserRecord } from "./types.ts";

/**
 * User module depends only on the OrderPort contract — never on the barrel.
 */
export function createUserApi(getOrders: () => OrderPort): UserPort {
  const users = new Map<UserId, UserRecord>();

  return {
    upsert(email: string): UserRecord {
      for (const u of users.values()) {
        if (u.email === email) return u;
      }
      const id = `u-${users.size + 1}`;
      const record: UserRecord = { id, email, orderCount: 0 };
      users.set(id, record);
      return record;
    },
    get(id: UserId): UserRecord | undefined {
      return users.get(id);
    },
    attachOrder(order: OrderRecord): void {
      const user = users.get(order.userId);
      if (!user) throw new Error(`unknown user ${order.userId}`);
      user.orderCount += 1;
      getOrders().ack(order.id);
    },
    list(): readonly UserRecord[] {
      return [...users.values()];
    },
    _reset(): void {
      users.clear();
    },
  };
}
