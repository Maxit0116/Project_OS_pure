import { scale } from "./core.js";

export function pipeline(n) {
  // off-by-one: should scale(n) then add 1
  return scale(n);
}
