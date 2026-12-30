import { cartTotal, cartLabel } from "../checkout/cart.js";
import { computeTotl } from "../billing/totals.js";

export function summarizeOrder(items) {
  return {
    total: cartTotal(items),
    label: cartLabel(items),
    raw: computeTotl(items),
  };
}
