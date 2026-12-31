import { createOrderApi } from "./order.ts";
import { createUserApi } from "./user.ts";
import type { OrderPort, UserPort } from "./types.ts";

export type App = {
  users: UserPort;
  orders: OrderPort;
};

/**
 * Compose ports with lazy getters so neither module imports the other (or the
 * barrel) at evaluation time. Public exports remain stable via index.ts.
 */
export function createApp(): App {
  let users!: UserPort;
  let orders!: OrderPort;
  users = createUserApi(() => orders);
  orders = createOrderApi(() => users);
  users._reset();
  orders._reset();
  return { users, orders };
}

/** Stable named exports matching the historical barrel surface. */
export function createUserService(): UserPort {
  return createApp().users;
}

export function createOrderService(): OrderPort {
  return createApp().orders;
}
