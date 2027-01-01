import { createOrderService } from "./index.ts";
import type { OrderRecord, UserId, UserPort, UserRecord } from "./types.ts";

/**
 * BUG: value-imports createOrderService from the public barrel. The barrel
 * also re-exports this module, creating a circular ESM init / factory recursion.
 */
export function createUserService(): UserPort {
  const users = new Map<UserId, UserRecord>();
  const orders = createOrderService();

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
      orders.ack(order.id);
    },
    list(): readonly UserRecord[] {
      return [...users.values()];
    },
    _reset(): void {
      users.clear();
    },
  };
}
