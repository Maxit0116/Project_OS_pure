export { createDedupingClient } from "./service.ts";
export type { DedupingClientOptions } from "./service.ts";
export {
  inflightSize,
  resetInflightForTests,
} from "./inflight.ts";
export type { FetchFn, Clock } from "./types.ts";
