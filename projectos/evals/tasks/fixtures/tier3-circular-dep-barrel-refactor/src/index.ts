/**
 * Public barrel — BUG: re-exports modules that import *this* barrel for peer
 * factories, creating a circular runtime graph.
 */
export type {
  OrderId,
  OrderRecord,
  UserId,
  UserRecord,
} from "./types.ts";
export { createUserService, type UserService } from "./user.ts";
export { createOrderService, type OrderService } from "./order.ts";
export { createApp } from "./registry.ts";
