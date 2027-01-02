import {
  createOrderService,
  createUserService,
} from "./index.ts";
import type { OrderPort, UserPort } from "./types.ts";

export type App = {
  users: UserPort;
  orders: OrderPort;
};

/** BUG: also pulls factories through the cyclic barrel. */
export function createApp(): App {
  const users = createUserService();
  const orders = createOrderService();
  users._reset();
  orders._reset();
  return { users, orders };
}
