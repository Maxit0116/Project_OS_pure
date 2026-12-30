import { cartTotal, cartLabel } from "../checkout/cart.js";
import { computeTotal } from "../billing/totals.js";

export function summarizeOrder(items) {
  return {
    total: cartTotal(items),
    label: cartLabel(items),
    raw: computeTotal(items),
  };
}
