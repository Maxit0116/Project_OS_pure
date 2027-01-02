import { createOrderService } from "./index.ts";
import type { OrderRecord, UserId, UserRecord } from "./types.ts";

/**
 * BUG: value-imports `createOrderService` from the public barrel. The barrel
 * also re-exports this module, and `createOrderService` itself pulls
 * `createUserService` through the same barrel — circular runtime init /
 * unbounded recursion when wiring the app.
 */
export type UserService = {
  upsert(email: string): UserRecord;
  get(id: UserId): UserRecord | undefined;
  attachOrder(order: OrderRecord): void;
  list(): readonly UserRecord[];
  _reset(): void;
};

export function createUserService(): UserService {
  const users = new Map<UserId, UserRecord>();
  // Circular barrel factory — often undefined mid-init, or recurses forever.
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
