import { computeTotal } from "./billing.js";
export function checkout(items) {
  return computeTotal(items);
}
