/**
 * Public barrel — type + factory re-exports only. No peer module imports the
 * barrel for runtime values, so the cycle is gone while exports stay stable.
 */
export type {
  OrderId,
  OrderPort,
  OrderRecord,
  UserId,
  UserPort,
  UserRecord,
} from "./types.ts";
export type { UserPort as UserService, OrderPort as OrderService } from "./types.ts";
export { createUserApi } from "./user.ts";
export { createOrderApi } from "./order.ts";
export {
  createApp,
  createOrderService,
  createUserService,
} from "./registry.ts";
