import { calculateTotal } from "./billing.js";
export function checkout(items) {
  return calculateTotal(items);
}
