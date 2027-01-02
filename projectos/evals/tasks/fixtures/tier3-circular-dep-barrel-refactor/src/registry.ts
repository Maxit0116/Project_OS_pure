import {
  createOrderService,
  createUserService,
  type OrderService,
  type UserService,
} from "./index.ts";

export type App = {
  users: UserService;
  orders: OrderService;
};

/**
 * BUG: also pulls factories through the cyclic barrel, so createApp() trips
 * the user↔order factory recursion / TDZ.
 */
export function createApp(): App {
  const users = createUserService();
  const orders = createOrderService();
  users._reset();
  orders._reset();
  return { users, orders };
}
