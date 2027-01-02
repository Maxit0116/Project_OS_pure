export type {
  Customer,
  CustomerV1,
  CustomerV2,
  WireCustomer,
} from "./schema/types.ts";
export { migrateToV2 } from "./schema/migrate.ts";
export { validateWire } from "./schema/validate.ts";
export { adaptIncoming, adaptOutgoing, toV1Compat } from "./adapter/compat.ts";
export { CustomerStore } from "./store/records.ts";
export { serializeCustomer } from "./format/serialize.ts";
export { createCustomerApi } from "./api/handler.ts";
